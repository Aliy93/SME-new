import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalTicket,
} from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiAuth, ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { ApiChangeReason, ChangeReason } from '#core/presentation/decorators/change-reason.decorator.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { LIST_TEMPLATE_HEADER, LIST_TEMPLATE_ROWS } from '#modules/lending/domain/eligibility-list.js';
import { toLocalPhone } from '#modules/lending/domain/format.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import {
  csvFile,
  exportFormat,
  LendingFileDto,
  tableFile,
  type LendingFile,
} from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { CATALOGUE_ACTIONS } from '../application/catalogue-approval.handlers.js';
import { EligibilityListsUseCases } from '../application/eligibility-lists.use-cases.js';
import { ScoringUseCases } from '../application/scoring.use-cases.js';
import {
  CreateListSchema,
  CreditScoringDto,
  DataSetDto,
  DataSetSchema,
  DataSetUpdateSchema,
  EligibilityListDto,
  ImportListSchema,
  ListImportDto,
  SampleColumnsDto,
  ScoringModelSchema,
  UploadResultDto,
  UploadSchema,
} from './catalogue.dto.js';
import { dataSetDto, listDto } from './catalogue.mappers.js';

const ProviderQuery = z.object({ providerId: LendingId });
const ExportListQuery = z.object({ format: exportFormat });

/**
 * Saved customer lists (who may take a product). Uploads are audit-logged
 * rather than queued for approval; attaching a list to a product is a product
 * change, which is.
 */
@ApiTags('Lending — Customer lists')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/eligibility-lists', version: '1' })
export class EligibilityListsController extends BaseController {
  constructor(private readonly lists: EligibilityListsUseCases) {
    super();
  }

  @Get()
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'Customer lists of a provider' })
  @ApiEnvelope(200, 'Lists', { type: 'array', items: EligibilityListDto.ref })
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderQuery)) query: z.infer<typeof ProviderQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof EligibilityListDto>>>> {
    return this.ok((await this.lists.list(principal, query.providerId)).map(listDto));
  }

  @Get('template')
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'A template to fill in (phone, optional name)' })
  @ApiEnvelope(200, 'CSV file', LendingFileDto)
  template(): ApiResult<LendingFile> {
    return this.ok(csvFile('eligible-customers-template.csv', LIST_TEMPLATE_HEADER, LIST_TEMPLATE_ROWS));
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions(lp('products', 'create'))
  @ApiOperation({ summary: 'Create a list from a spreadsheet (.xlsx or .csv, base64)' })
  @ApiZodBody(CreateListSchema)
  @ApiEnvelope(201, 'Created', ListImportDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(CreateListSchema)) body: z.infer<typeof CreateListSchema>,
  ): Promise<ApiResult<ApiDto<typeof ListImportDto>>> {
    const { list, summary, parsed } = await this.lists.create(principal, {
      providerId: body.providerId,
      name: body.name,
      description: body.description ?? null,
      file: body.file,
    });
    return this.ok(
      { list: listDto(list), summary, rejections: parsed.rejections.slice(0, 100) },
      `${list.name} saved with ${summary.total.toLocaleString('en-US')} customers.`,
    );
  }

  @Post(':id/import')
  @HttpCode(200)
  @RequirePermissions(lp('products', 'update'))
  @ApiOperation({ summary: 'Load a spreadsheet into a list (replace or append)' })
  @ApiZodBody(ImportListSchema)
  @ApiEnvelope(200, 'Imported', ListImportDto)
  async import(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ImportListSchema)) body: z.infer<typeof ImportListSchema>,
  ): Promise<ApiResult<ApiDto<typeof ListImportDto>>> {
    const { list, summary, parsed } = await this.lists.import(principal, id, body.mode, body.file);
    const parts = [
      `${summary.added.toLocaleString('en-US')} added`,
      body.mode === 'replace' && `${summary.removed.toLocaleString('en-US')} removed`,
      `${summary.total.toLocaleString('en-US')} on the list now`,
    ].filter(Boolean);
    return this.ok(
      { list: listDto(list), summary, rejections: parsed.rejections.slice(0, 100) },
      `${list.name}: ${parts.join(', ')}.`,
    );
  }

  @Get(':id/export')
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'The customers on a list, as a CSV or Excel file that uploads straight back in' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async export(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Query(zod(ExportListQuery)) query: z.infer<typeof ExportListQuery>,
  ): Promise<ApiResult<LendingFile>> {
    const { list, entries } = await this.lists.entries(principal, id);
    return this.ok(
      tableFile(
        query.format,
        list.name,
        ['phone', 'name'],
        entries.map((e) => [toLocalPhone(e.phoneNumber), e.fullName ?? '']),
      ),
    );
  }

  @Delete(':id')
  @RequirePermissions(lp('products', 'delete'))
  @ApiOperation({ summary: 'Delete a list no product uses' })
  @ApiEnvelope(200, 'Deleted', EligibilityListDto)
  async delete(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof EligibilityListDto>>> {
    const list = await this.lists.delete(principal, id);
    return this.ok(listDto(list), `${list.name} deleted.`);
  }
}

/** Credit scoring set-up: field list, model (maker–checker) and data sets. */
@ApiTags('Lending — Credit scoring')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/credit-scoring', version: '1' })
export class CreditScoringController extends BaseController {
  constructor(
    private readonly scoring: ScoringUseCases,
    private readonly environment: LendingEnvironment,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get(':providerId')
  @RequirePermissions(lp('credit-scoring', 'read'))
  @ApiOperation({ summary: 'Scoring model, field list and data sets of a provider' })
  @ApiEnvelope(200, 'Credit scoring', CreditScoringDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('providerId', zod(LendingId)) providerId: string,
  ): Promise<ApiResult<ApiDto<typeof CreditScoringDto>>> {
    await this.scoring.assertProvider(principal, providerId);
    const [model, catalogue, dataSets] = await Promise.all([
      this.scoring.model(providerId),
      this.scoring.fieldCatalogue(providerId),
      this.scoring.dataSetList(providerId),
    ]);
    return this.ok({
      providerId,
      model,
      catalogue,
      dataSets: dataSets.map(dataSetDto),
      bankSimulated: this.environment.coreBankingSimulated,
    });
  }

  @Post(':providerId/model')
  @HttpCode(202)
  @RequirePermissions(lp('credit-scoring', 'update'))
  @ApiOperation({ summary: 'Request a new scoring model' })
  @ApiZodBody(ScoringModelSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async model(
    @CurrentPrincipal() principal: Principal,
    @Param('providerId', zod(LendingId)) providerId: string,
    @Body(zod(ScoringModelSchema)) body: z.infer<typeof ScoringModelSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    await this.scoring.assertProvider(principal, providerId);
    const parameters = await this.scoring.prepareModel(providerId, body.parameters);
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.scoringModel,
      principal,
      payload: { providerId, parameters },
      comment,
      execute: () => Promise.reject(new Error('Scoring changes always need approval.')),
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Post(':providerId/data-sets')
  @HttpCode(201)
  @RequirePermissions(lp('credit-scoring', 'create'))
  @ApiOperation({ summary: 'Declare a data set (columns, one phone-number identifier)' })
  @ApiZodBody(DataSetSchema)
  @ApiEnvelope(201, 'Created', DataSetDto)
  async createDataSet(
    @CurrentPrincipal() principal: Principal,
    @Param('providerId', zod(LendingId)) providerId: string,
    @Body(zod(DataSetSchema)) body: z.infer<typeof DataSetSchema>,
  ): Promise<ApiResult<ApiDto<typeof DataSetDto>>> {
    return this.ok(dataSetDto(await this.scoring.createDataSet(principal, providerId, body)), 'Data set created.');
  }

  @Post(':providerId/data-sets/sample')
  @HttpCode(200)
  @RequirePermissions(lp('credit-scoring', 'create'))
  @ApiOperation({
    summary: "Read a sample file's columns to start a data set from (nothing is stored)",
  })
  @ApiZodBody(UploadSchema)
  @ApiEnvelope(200, 'Columns', SampleColumnsDto)
  async sampleColumns(
    @CurrentPrincipal() principal: Principal,
    @Param('providerId', zod(LendingId)) providerId: string,
    @Body(zod(UploadSchema)) body: z.infer<typeof UploadSchema>,
  ): Promise<ApiResult<ApiDto<typeof SampleColumnsDto>>> {
    return this.ok(await this.scoring.sampleColumns(principal, providerId, body.file));
  }

  @Patch('data-sets/:id')
  @RequirePermissions(lp('credit-scoring', 'update'))
  @ApiOperation({
    summary:
      "Change a data set's name and columns (refused while the model reads what would change)",
  })
  @ApiZodBody(DataSetUpdateSchema)
  @ApiEnvelope(200, 'Updated', DataSetDto)
  async updateDataSet(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(DataSetUpdateSchema)) body: z.infer<typeof DataSetUpdateSchema>,
  ): Promise<ApiResult<ApiDto<typeof DataSetDto>>> {
    return this.ok(
      dataSetDto(await this.scoring.updateDataSet(principal, id, body)),
      'Data set saved.',
    );
  }

  @Delete('data-sets/:id')
  @RequirePermissions(lp('credit-scoring', 'delete'))
  @ApiOperation({
    summary: 'Delete a data set and its rows (refused while the model reads its columns)',
  })
  @ApiEnvelope(200, 'Deleted', DataSetDto)
  async deleteDataSet(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof DataSetDto>>> {
    const deleted = await this.scoring.deleteDataSet(principal, id);
    return this.ok(dataSetDto(deleted), `${deleted.name} deleted.`);
  }

  @Post('data-sets/:id/uploads')
  @HttpCode(200)
  @RequirePermissions(lp('credit-scoring', 'create'))
  @ApiOperation({ summary: 'Upload borrower data (.xlsx or .csv, base64)' })
  @ApiZodBody(UploadSchema)
  @ApiEnvelope(200, 'Uploaded', UploadResultDto)
  async upload(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(UploadSchema)) body: z.infer<typeof UploadSchema>,
  ): Promise<ApiResult<ApiDto<typeof UploadResultDto>>> {
    const result = await this.scoring.upload(principal, id, body.file);
    return this.ok(result, `${result.accepted} of ${result.totalRows} rows loaded.`);
  }
}
