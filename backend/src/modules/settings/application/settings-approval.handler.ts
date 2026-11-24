import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalDisplay,
  type ApprovalGate,
  type ApprovalHandler,
  type ApprovalPresentation,
} from '#core/application/ports/approval.port.js';
import type { SettingDefinition, SettingValue } from '#core/application/ports/settings.port.js';
import { ValidationError } from '#core/domain/errors/app-error.js';
import { validateSettings } from './setting-definitions.js';
import { SettingsService } from './settings.service.js';

type Payload = { values: Record<string, SettingValue> };

/** The action under which sensitive settings changes wait for a checker. */
export const SENSITIVE_SETTINGS_ACTION = 'settings.update';

function show(definition: SettingDefinition | undefined, value: SettingValue): ApprovalDisplay {
  if (value === null || value === '') return { type: 'text', text: '(default)', muted: true };
  if (definition?.type === 'boolean') return { type: 'text', text: value ? 'On' : 'Off' };
  if (definition?.type === 'color' && typeof value === 'string')
    return { type: 'color', hex: value };
  if (definition?.type === 'image') return { type: 'text', text: 'Image', muted: true };
  const text = String(value);
  const unit = definition?.unit ? ` ${definition.unit}` : '';
  return text.length > 120 ? { type: 'long', text } : { type: 'text', text: `${text}${unit}` };
}

/**
 * Maker–checker for sensitive settings (SettingDefinition.sensitive). The
 * settings screen sends sensitive changes here while
 * "security.requireApprovalForSettings" is on; the values are validated again
 * when the change is applied.
 */
@Injectable()
export class SettingsApprovalHandler implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    const definitions = () => new Map(this.settings.definitions().map((d) => [d.key, d]));
    const label = (key: string) => definitions().get(key)?.label ?? key;

    const handler: ApprovalHandler<Payload> = {
      action: SENSITIVE_SETTINGS_ACTION,
      resourceType: 'Setting',
      checkerPermissions: ['settings:manage'],
      // The settings screen only submits while the switch is on.
      mandatory: true,
      describe: async (payload) => {
        const issues = validateSettings(definitions(), payload.values);
        if (issues.length) throw new ValidationError(issues);
        const current = await this.settings.all();
        const keys = Object.keys(payload.values);
        return {
          resourceId: null,
          summary: `Change ${keys.map(label).join(', ')}`.slice(0, 300),
          before: Object.fromEntries(keys.map((k) => [k, current[k] ?? null])),
          after: { ...payload.values },
        };
      },
      execute: async (payload, maker) => {
        await this.settings.update(payload.values, maker.userId);
        return { keys: Object.keys(payload.values) };
      },
      present: async (payload, request): Promise<ApprovalPresentation> => {
        const defs = definitions();
        const current = await this.settings.all();
        const pending = request.status === 'PENDING';
        const rows = Object.entries(payload.values).map(([key, value]) => {
          const before = pending
            ? (current[key] ?? null)
            : ((request.before?.[key] as SettingValue) ?? null);
          return {
            label: label(key),
            before: show(defs.get(key), before),
            after: show(defs.get(key), value),
            changed: before !== value,
          };
        });
        const drifted =
          pending &&
          Object.keys(payload.values).some(
            (k) => (request.before?.[k] ?? null) !== (current[k] ?? null),
          );
        return {
          sentence: 'Approving changes these settings for everyone, at once.',
          impact: [],
          rows,
          comparedWith: pending ? 'NOW' : 'AT_REQUEST',
          drifted,
          subject: { label: 'Settings', name: 'Settings', href: '/settings' },
          reason: null,
        };
      },
    };
    this.gate.register(handler);
  }
}
