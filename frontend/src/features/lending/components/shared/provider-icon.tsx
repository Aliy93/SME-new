import {
  Briefcase,
  Building2,
  Coins,
  CreditCard,
  HandCoins,
  Landmark,
  PiggyBank,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/shared/lib/cn';

/** The icons a provider may pick without uploading one (the backend accepts these names). */
export const PROVIDER_ICONS: Record<string, LucideIcon> = {
  Landmark,
  Building2,
  Briefcase,
  Wallet,
  CreditCard,
  PiggyBank,
  Coins,
  HandCoins,
};

/** Largest uploaded icon (the backend's cap). */
export const MAX_PROVIDER_ICON_BYTES = 64 * 1024;

export const isUploadedIcon = (icon: string | null | undefined) =>
  typeof icon === 'string' && icon.startsWith('data:');

/**
 * A provider's mark: a named icon tinted with its colour, or the image it
 * uploaded (rendered only through <img>, so an SVG cannot run script).
 * Decorative: the provider's name is always beside it.
 */
export function ProviderIcon({
  icon,
  color,
  className,
}: Readonly<{ icon: string; color?: string; className?: string }>) {
  if (isUploadedIcon(icon)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- an inline data: URI, not a remote image
      <img
        src={icon}
        alt=""
        aria-hidden
        className={cn('size-5 shrink-0 object-contain', className)}
      />
    );
  }
  const Icon = PROVIDER_ICONS[icon] ?? Landmark;
  return (
    <Icon
      aria-hidden
      className={cn('size-5 shrink-0', className)}
      style={color ? { color } : undefined}
    />
  );
}
