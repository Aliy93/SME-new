import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { Public } from '#core/presentation/decorators/metadata.decorators.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseUserAmount, toCents, type Cents } from '#modules/lending/domain/money.js';
import {
  LENDING_RATE_LIMITS,
  type LendingRateLimits,
} from '#modules/lending/kernel/application/ports/lending-rate-limits.port.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { describeFee, describeInterest } from '#modules/lending/catalogue/application/products.use-cases.js';
import { QuoteDto } from '#modules/lending/catalogue/presentation/catalogue.dto.js';
import {
  loanViewDto,
  RepaymentSchema,
  repaymentDto,
} from '#modules/lending/servicing/presentation/servicing.dto.js';
import { BorrowerAppUseCases, type BorrowerSession, shownReason, withChoice } from '../application/borrower-app.use-cases.js';
import {
  AccountsRefreshedDto,
  AmountSchema,
  ApplySchema,
  ChooseAccountSchema,
  BorrowerApplicationDto,
  BorrowerEligibilityDto,
  BorrowerLoanDto,
  BorrowerProductDto,
  DocumentItemDto,
  DocumentSubmittedDto,
  DocumentUploadSchema,
  UploadPartDto,
  UploadPartSchema,
  UploadStartedDto,
  UploadStartSchema,
  HomeDto,
  MeDto,
  OffersChoiceSchema,
  Money,
  PaymentStatusDto,
  PendingPaymentDto,
  ProfileDto,
  ProviderCreditDto,
  RepayStartedDto,
  SubmittedDto,
} from './borrower-app.dto.js';
import {
  BORROWER_SESSION_HEADER,
  type BorrowerContext,
  BorrowerSessionGuard,
  BorrowerSessionInterceptor,
  clientMeta,
  CurrentBorrower,
  enforceLimit,
} from './borrower-session.guard.js';

const BorrowerLoanDetailDto = apiSchema(
  'LendingBorrowerLoanDetail',
  z.object({
    loan: BorrowerLoanDto.zod,
    repayments: z.array(RepaymentSchema),
    /** A wallet payment still waiting for the PIN: the app resumes waiting on it. */
    pendingPayment: z
      .object({ transactionId: z.string(), amount: Money, expiresAt: z.string() })
      .nullable(),
  }),
);
const BorrowerAccountDto = apiSchema(
  'LendingBorrowerAccount',
  z.object({
    accountNumber: z.string(),
    accountName: z.string().nullable(),
    /** The account in use: the one chosen, or the only one. */
    chosen: z.boolean(),
    source: z.string(),
    verifiedAt: z.string(),
  }),
);

const session = (ctx: BorrowerContext): BorrowerSession => ({
  borrower: ctx.borrower,
  isTest: ctx.session.isTest === true,
  superAppToken: ctx.session.superAppToken,
});

function cents(raw: string): Cents {
  const amount = parseUserAmount(raw);
  if (amount === null) throw new ApiError(400, 'Enter a valid amount.', 'amount');
  return amount;
}

/**
 * The borrower app API. Every route acts for the borrower in the signed
 * session the BFF presents — there is no borrower id in any path or body.
 */
@ApiTags('Lending — Borrower app')
@ApiStandardErrors()
@ApiHeader({ name: BORROWER_SESSION_HEADER, required: true, description: 'Borrower session (held by the BFF)' })
@Public()
@UseGuards(BorrowerSessionGuard)
@UseInterceptors(BorrowerSessionInterceptor)
@Controller({ path: 'lending/app', version: '1' })
export class BorrowerAppController extends BaseController {
  constructor(
    private readonly app: BorrowerAppUseCases,
    @Inject(LENDING_RATE_LIMITS) private readonly limits: LendingRateLimits,
  ) {
    super();
  }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in borrower' })
  @ApiEnvelope(200, 'Borrower', MeDto)
  async me(@CurrentBorrower() ctx: BorrowerContext): Promise<ApiResult<ApiDto<typeof MeDto>>> {
    return this.ok(await this.app.me(session(ctx)));
  }

  @Get('home')
  @ApiOperation({ summary: 'Lenders, open loans, applications under review and accounts' })
  @ApiEnvelope(200, 'Home', HomeDto)
  async home(@CurrentBorrower() ctx: BorrowerContext): Promise<ApiResult<ApiDto<typeof HomeDto>>> {
    const home = await this.app.home(session(ctx));
    return this.ok({
      ...home,
      loans: home.loans.map((l) => ({
        ...loanViewDto(l),
        providerId: l.providerId,
        payoutUnconfirmed: l.payoutUnconfirmed,
        staffRepaymentPending: l.staffRepaymentPending,
      })),
    });
  }

  @Get('profile')
  @ApiOperation({ summary: 'Verified accounts, loan history summary and documents' })
  @ApiEnvelope(200, 'Profile', ProfileDto)
  async profile(@CurrentBorrower() ctx: BorrowerContext): Promise<ApiResult<ApiDto<typeof ProfileDto>>> {
    const profile = await this.app.profile(session(ctx));
    return this.ok({
      ...profile,
      accounts: profile.accounts.map((a) => ({ ...a, verifiedAt: a.verifiedAt.toISOString() })),
    });
  }

  // Each change the app makes has a POST form: bank proxies and some super-app
  // containers drop PUT and DELETE before they reach the server, and the app
  // then only sees a failed connection. The PUT and DELETE forms stay for app
  // copies already open on phones.

  @Post('offers')
  @HttpCode(200)
  @ApiOperation({ summary: 'Whether the borrower wants offers by SMS' })
  @ApiZodBody(OffersChoiceSchema)
  @ApiEnvelope(200, 'Recorded')
  async offers(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(OffersChoiceSchema)) body: z.infer<typeof OffersChoiceSchema>,
  ): Promise<ApiResult<null>> {
    await this.app.setOffers(session(ctx), body.accepts);
    return this.empty('Saved.');
  }

  @Put('offers')
  @ApiOperation({ summary: 'Whether the borrower wants offers by SMS (as POST /offers)' })
  @ApiZodBody(OffersChoiceSchema)
  @ApiEnvelope(200, 'Recorded')
  offersByPut(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(OffersChoiceSchema)) body: z.infer<typeof OffersChoiceSchema>,
  ): Promise<ApiResult<null>> {
    return this.offers(ctx, body);
  }

  @Get('products')
  @ApiOperation({ summary: 'Products this borrower may apply for' })
  @ApiEnvelope(200, 'Products', { type: 'array', items: BorrowerProductDto.ref })
  async products(
    @CurrentBorrower() ctx: BorrowerContext,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerProductDto>>>> {
    const rows = await this.app.productList(session(ctx));
    return this.ok(
      rows.flatMap(({ product, provider }) => {
        if (!provider) return [];
        const d = product.definition();
        return [
          {
            id: product.id,
            code: d.code,
            name: d.name,
            description: d.description,
            providerId: provider.id,
            providerName: provider.name,
            providerColor: provider.colorHex,
            providerIcon: provider.icon,
            minAmount: toCents(d.minAmount),
            maxAmount: toCents(d.maxAmount),
            durationDays: d.durationDays,
            installmentCount: d.installmentCount,
            serviceFee: describeFee(d.serviceFeeType, d.serviceFeeValue),
            interest: describeInterest(d.interestType, d.interestValue, d.interestBasis),
            hasPenalties: d.penaltyRules.length > 0,
            requiresReview: d.requiresReview,
          },
        ];
      }),
    );
  }

  @Get('products/:id/eligibility')
  @ApiOperation({ summary: 'Whether the borrower qualifies, the limit, and what applying needs' })
  @ApiEnvelope(200, 'Eligibility', BorrowerEligibilityDto)
  async eligibility(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof BorrowerEligibilityDto>>> {
    await enforceLimit(this.limits, res, 'eligibility', ctx.borrower.id);
    return this.ok(await this.app.eligibility(session(ctx), id));
  }

  @Post('products/:id/quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'Fee, interest, tax and schedule for an amount' })
  @ApiZodBody(AmountSchema)
  @ApiEnvelope(200, 'Quote', QuoteDto)
  async quote(
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(AmountSchema)) body: z.infer<typeof AmountSchema>,
  ): Promise<ApiResult<ApiDto<typeof QuoteDto>>> {
    return this.ok(await this.app.quote(id, cents(body.amount)));
  }

  @Get('providers/:id/credit')
  @ApiOperation({ summary: "The borrower's limit and offers with one lender" })
  @ApiEnvelope(200, 'Credit', ProviderCreditDto)
  async providerCredit(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof ProviderCreditDto>>> {
    await enforceLimit(this.limits, res, 'eligibility', ctx.borrower.id);
    return this.ok(await this.app.providerCredit(session(ctx), id));
  }

  @Get('applications')
  @ApiOperation({ summary: "The borrower's applications, newest first" })
  @ApiEnvelope(200, 'Applications', { type: 'array', items: BorrowerApplicationDto.ref })
  async applications(
    @CurrentBorrower() ctx: BorrowerContext,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerApplicationDto>>>> {
    const rows = await this.app.applicationList(session(ctx));
    return this.ok(
      rows.map((a) => ({
        id: a.id,
        applicationNo: a.applicationNo,
        productName: a.productName,
        providerName: a.providerName,
        requestedAmount: a.requestedAmount,
        approvedAmount: a.approvedAmount,
        status: a.status,
        reviewNote: shownReason(a.status, a.reviewNote),
        loanId: a.loanId,
        documents: [],
        checklist: [],
        lapsesAt: null,
        reviewHours: 0,
        createdAt: a.createdAt.toISOString(),
      })),
    );
  }

  @Post('applications')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Apply: disburses at once, waits for review when the product asks, or waits for documents still being checked',
  })
  @ApiZodBody(ApplySchema)
  @ApiEnvelope(200, 'Submitted', SubmittedDto)
  async apply(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(ApplySchema)) body: z.infer<typeof ApplySchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof SubmittedDto>>> {
    await enforceLimit(
      this.limits,
      res,
      'loanApplication',
      ctx.borrower.id,
      'Too many applications. Please wait a few minutes.',
    );
    return this.ok(
      await this.app.apply(session(ctx), {
        productId: body.productId,
        amount: cents(body.amount),
        accountNumber: body.accountNumber,
        acceptedTermsId: body.acceptedTermsId ?? null,
      }),
    );
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'One application, with the documents the decision relied on' })
  @ApiEnvelope(200, 'Application', BorrowerApplicationDto)
  async application(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof BorrowerApplicationDto>>> {
    const a = await this.app.application(session(ctx), id);
    return this.ok({
      id: a.id,
      applicationNo: a.applicationNo,
      productName: a.productName,
      providerName: a.providerName,
      requestedAmount: a.requestedAmount,
      approvedAmount: a.approvedAmount,
      status: a.status,
      reviewNote: a.reviewNote,
      loanId: a.loanId,
      documents: a.documents,
      checklist: a.checklist,
      lapsesAt: a.lapsesAt?.toISOString() ?? null,
      reviewHours: a.reviewHours,
      createdAt: a.createdAt.toISOString(),
    });
  }

  @Post('applications/:id/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Withdraw an application still waiting for review or for documents' })
  @ApiEnvelope(200, 'Cancelled')
  async cancel(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<null>> {
    await this.app.cancel(session(ctx), id);
    return this.empty('Application cancelled.');
  }

  @Delete('applications/:id')
  @ApiOperation({ summary: 'Withdraw an application (as POST /applications/{id}/withdraw)' })
  @ApiEnvelope(200, 'Cancelled')
  cancelByDelete(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<null>> {
    return this.cancel(ctx, id);
  }

  @Get('loans')
  @ApiOperation({ summary: "The borrower's loans, newest first, as of today" })
  @ApiEnvelope(200, 'Loans', { type: 'array', items: BorrowerLoanDto.ref })
  async loans(@CurrentBorrower() ctx: BorrowerContext): Promise<ApiResult<Array<ApiDto<typeof BorrowerLoanDto>>>> {
    return this.ok(
      (await this.app.loans(session(ctx))).map((l) => ({
        ...loanViewDto(l),
        payoutUnconfirmed: l.payoutUnconfirmed,
        staffRepaymentPending: l.staffRepaymentPending,
      })),
    );
  }

  @Get('loans/:id')
  @ApiOperation({ summary: 'A loan as of today, with its repayments' })
  @ApiEnvelope(200, 'Loan', BorrowerLoanDetailDto)
  async loan(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof BorrowerLoanDetailDto>>> {
    const { view, repayments, pendingPayment } = await this.app.loan(session(ctx), id);
    return this.ok({
      loan: {
        ...loanViewDto(view),
        payoutUnconfirmed: view.payoutUnconfirmed,
        staffRepaymentPending: view.staffRepaymentPending,
      },
      repayments: repayments.map(repaymentDto),
      pendingPayment: pendingPayment && { ...pendingPayment, expiresAt: pendingPayment.expiresAt.toISOString() },
    });
  }

  @Post('loans/:id/repay')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start a wallet repayment, up to what the loan owes today' })
  @ApiZodBody(AmountSchema)
  @ApiEnvelope(200, 'Payment started', RepayStartedDto)
  async repay(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(AmountSchema)) body: z.infer<typeof AmountSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof RepayStartedDto>>> {
    await enforceLimit(this.limits, res, 'paymentInitiation', ctx.borrower.id);
    const started = await this.app.repay(session(ctx), id, cents(body.amount));
    return this.ok({ ...started, expiresAt: started.expiresAt?.toISOString() ?? null });
  }

  // Before payments/:transactionId, which would take "pending" for an id.
  @Get('payments/pending')
  @ApiOperation({ summary: "The borrower's wallet payment still in flight, if any (to pick the wait back up)" })
  @ApiEnvelope(200, 'Pending payment', PendingPaymentDto)
  async pendingPayment(@CurrentBorrower() ctx: BorrowerContext): Promise<ApiResult<ApiDto<typeof PendingPaymentDto>>> {
    const pending = await this.app.pendingPayment(session(ctx));
    return this.ok({
      payment: pending && {
        ...pending,
        startedAt: pending.startedAt.toISOString(),
        expiresAt: pending.expiresAt.toISOString(),
      },
    });
  }

  @Get('payments/:transactionId')
  @ApiOperation({ summary: 'Where a wallet payment stands' })
  @ApiEnvelope(200, 'Payment', PaymentStatusDto)
  async payment(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('transactionId', zod(z.string().trim().min(1).max(100))) transactionId: string,
  ): Promise<ApiResult<ApiDto<typeof PaymentStatusDto>>> {
    return this.ok(await this.app.payment(session(ctx), transactionId));
  }

  @Get('documents')
  @ApiOperation({ summary: "The borrower's documents: the bank's, and any a lender asked for" })
  @ApiEnvelope(200, 'Documents', { type: 'array', items: DocumentItemDto.ref })
  async documents(
    @CurrentBorrower() ctx: BorrowerContext,
  ): Promise<ApiResult<Array<ApiDto<typeof DocumentItemDto>>>> {
    return this.ok(await this.app.documentList(session(ctx)));
  }

  @Post('documents')
  @HttpCode(200)
  @ApiOperation({ summary: 'Provide a document (base64 file) or a typed value, or a new version of one' })
  @ApiZodBody(DocumentUploadSchema)
  @ApiEnvelope(200, 'Sent for review', DocumentSubmittedDto)
  async submitDocument(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(DocumentUploadSchema)) body: z.infer<typeof DocumentUploadSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof DocumentSubmittedDto>>> {
    await enforceLimit(this.limits, res, 'documentUpload', ctx.borrower.id);
    const sendsFile = Boolean(body.file ?? body.uploadId);
    const result = await this.app.submitDocument(session(ctx), {
      documentTypeId: body.documentTypeId,
      file: body.file ?? null,
      uploadId: body.uploadId ?? null,
      value: sendsFile ? null : (body.value?.trim() ?? null),
      expiresOn: body.expiresOn || null,
    });
    return this.ok(
      result,
      result.replacesApproved
        ? 'Sent for review. Your approved document stays in use until this one is approved.'
        : 'Sent for review. We will let you know by SMS.',
    );
  }

  @Post('uploads')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Start sending a file in pieces (each small enough for any network on the way); then POST each part, then the document with uploadId',
  })
  @ApiZodBody(UploadStartSchema)
  @ApiEnvelope(200, 'Started', UploadStartedDto)
  async startUpload(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(UploadStartSchema)) body: z.infer<typeof UploadStartSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof UploadStartedDto>>> {
    await enforceLimit(this.limits, res, 'uploadStart', ctx.borrower.id);
    const started = await this.app.startUpload(session(ctx), {
      fileName: body.fileName,
      size: body.size,
      sha256: body.sha256 ?? null,
    });
    return this.ok({ ...started, expiresAt: started.expiresAt.toISOString() });
  }

  @Post('uploads/:id/parts')
  @HttpCode(200)
  @ApiOperation({ summary: 'One piece of a file being sent in pieces (base64)' })
  @ApiZodBody(UploadPartSchema)
  @ApiEnvelope(200, 'Received', UploadPartDto)
  async uploadPart(
    @CurrentBorrower() ctx: BorrowerContext,
    @Param('id', zod(z.uuid())) id: string,
    @Body(zod(UploadPartSchema)) body: z.infer<typeof UploadPartSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof UploadPartDto>>> {
    await enforceLimit(this.limits, res, 'uploadPart', ctx.borrower.id);
    const { parts } = await this.app.uploadPart(session(ctx), id, body.index, body.content);
    return this.ok({ index: body.index, parts });
  }

  @Get('accounts')
  @ApiOperation({ summary: "The borrower's verified bank accounts" })
  @ApiEnvelope(200, 'Accounts', { type: 'array', items: BorrowerAccountDto.ref })
  async accounts(
    @CurrentBorrower() ctx: BorrowerContext,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerAccountDto>>>> {
    return this.ok(accountsDto(await this.app.accounts(session(ctx))));
  }

  @Post('accounts/chosen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Choose the account loans are paid into and credit scoring reads (one of the verified accounts)',
  })
  @ApiZodBody(ChooseAccountSchema)
  @ApiEnvelope(200, 'Accounts', { type: 'array', items: BorrowerAccountDto.ref })
  async chooseAccount(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(ChooseAccountSchema)) body: z.infer<typeof ChooseAccountSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerAccountDto>>>> {
    await enforceLimit(this.limits, res, 'accountChoice', ctx.borrower.id);
    const accounts = await this.app.chooseAccount(session(ctx), body.accountNumber, clientMeta());
    return this.ok(accountsDto(accounts), 'Account saved.');
  }

  @Put('accounts/chosen')
  @ApiOperation({ summary: 'Choose the account loans are paid into (as POST /accounts/chosen)' })
  @ApiZodBody(ChooseAccountSchema)
  @ApiEnvelope(200, 'Accounts', { type: 'array', items: BorrowerAccountDto.ref })
  chooseAccountByPut(
    @CurrentBorrower() ctx: BorrowerContext,
    @Body(zod(ChooseAccountSchema)) body: z.infer<typeof ChooseAccountSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerAccountDto>>>> {
    return this.chooseAccount(ctx, body, res);
  }

  @Post('accounts/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: "Reload the borrower's accounts from core banking, by the session's phone number" })
  @ApiEnvelope(200, 'Accounts', AccountsRefreshedDto)
  async refreshAccounts(
    @CurrentBorrower() ctx: BorrowerContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof AccountsRefreshedDto>>> {
    await enforceLimit(this.limits, res, 'accountLookup', ctx.borrower.id);
    return this.ok(await this.app.refreshAccounts(session(ctx), clientMeta()));
  }
}

/** Verified accounts with the one in use marked. */
function accountsDto(accounts: Parameters<typeof withChoice>[0]): Array<ApiDto<typeof BorrowerAccountDto>> {
  const marked = withChoice(accounts);
  return accounts.map((a, i) => ({ ...marked[i]!, source: a.source, verifiedAt: a.verifiedAt.toISOString() }));
}
