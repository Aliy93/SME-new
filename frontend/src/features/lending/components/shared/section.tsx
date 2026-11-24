import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { Card } from '@/shared/ui/card';

/** A titled block of a detail page (figures, a sub-table, a form). */
export function Section({
  title,
  description,
  actions,
  flush,
  className,
  children,
}: Readonly<{
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** No inner padding: for content that brings its own edges (a table). */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <Card className={cn('overflow-hidden', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      <div className={flush ? '[&>div]:rounded-none [&>div]:border-0' : 'p-4'}>{children}</div>
    </Card>
  );
}

/** Label–value pairs in a responsive grid (the facts of a record). */
export function Facts({
  items,
  columns = 3,
}: Readonly<{
  items: Array<{ label: string; value: ReactNode; hidden?: boolean }>;
  columns?: 2 | 3 | 4;
}>) {
  const grid = {
    2: 'sm:grid-cols-2',
    3: 'sm:grid-cols-2 lg:grid-cols-3',
    4: 'sm:grid-cols-2 lg:grid-cols-4',
  };
  return (
    <dl className={cn('grid grid-cols-1 gap-x-6 gap-y-3 text-sm', grid[columns])}>
      {items
        .filter((item) => !item.hidden)
        .map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5 break-words">{item.value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A back link + loading / error shell is repeated by every detail page: the figure tiles are too. */
export function FigureTiles({
  items,
}: Readonly<{
  items: Array<{ label: string; value: ReactNode; strong?: boolean; tone?: 'danger' | 'success' }>;
}>) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <Card key={item.label} className="p-3">
          <p className="text-xs text-muted-foreground">{item.label}</p>
          <p
            className={cn(
              'mt-1 tabular',
              item.strong ? 'text-xl font-bold' : 'text-lg font-semibold',
              item.tone === 'danger' && 'text-danger',
              item.tone === 'success' && 'text-success',
            )}
          >
            {item.value}
          </p>
        </Card>
      ))}
    </div>
  );
}
