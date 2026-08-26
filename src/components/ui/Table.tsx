import * as React from "react";
import { cn } from "./cn";

export interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  /** Accessible name. Rendered as a visible caption unless `captionHidden`. */
  caption?: React.ReactNode;
  captionHidden?: boolean;
  /** Class applied to the scroll container, not the table. */
  containerClassName?: string;
  stickyHeader?: boolean;
}

/**
 * A table that never makes the page scroll sideways: the horizontal overflow
 * is owned by the wrapper, which is focusable so keyboard users can pan it.
 */
export function Table({
  caption,
  captionHidden = false,
  containerClassName,
  stickyHeader = false,
  className,
  children,
  ...rest
}: TableProps) {
  return (
    <div
      data-scroll-x=""
      tabIndex={0}
      role="region"
      aria-label={typeof caption === "string" ? caption : undefined}
      className={cn(
        "w-full max-w-full overflow-x-auto overscroll-x-contain",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand",
        containerClassName,
      )}
    >
      <table
        className={cn(
          "w-full min-w-max border-collapse text-left text-sm",
          stickyHeader && "[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10",
          className,
        )}
        {...rest}
      >
        {caption !== undefined ? (
          <caption
            className={cn(
              "px-4 py-3 text-left text-sm text-ink-2",
              captionHidden && "sr-only",
            )}
          >
            {caption}
          </caption>
        ) : null}
        {children}
      </table>
    </div>
  );
}

export function TableHead({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead className={cn("bg-surface-2", className)} {...rest}>
      {children}
    </thead>
  );
}

export function TableBody({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody className={cn("divide-y divide-line", className)} {...rest}>
      {children}
    </tbody>
  );
}

export interface TableRowProps
  extends React.HTMLAttributes<HTMLTableRowElement> {
  /** Subtle hover, for rows that expand or link somewhere. */
  interactive?: boolean;
}

export function TableRow({
  interactive = false,
  className,
  children,
  ...rest
}: TableRowProps) {
  return (
    <tr
      className={cn(
        interactive && "transition-colors duration-150 ease-out hover:bg-surface-2",
        className,
      )}
      {...rest}
    >
      {children}
    </tr>
  );
}

export interface TableHeaderCellProps
  extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** Right-aligns and switches on tabular figures. */
  numeric?: boolean;
}

export function TableHeaderCell({
  numeric = false,
  className,
  children,
  scope,
  ...rest
}: TableHeaderCellProps) {
  return (
    <th
      scope={scope ?? "col"}
      className={cn(
        "border-b border-line bg-surface-2 px-4 py-2.5 text-xs font-semibold tracking-wide text-ink-2 uppercase",
        numeric && "text-right tabular-nums",
        className,
      )}
      {...rest}
    >
      {children}
    </th>
  );
}

export interface TableCellProps
  extends React.TdHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  mono?: boolean;
}

export function TableCell({
  numeric = false,
  mono = false,
  className,
  children,
  ...rest
}: TableCellProps) {
  return (
    <td
      className={cn(
        "px-4 py-3 align-top text-sm text-ink",
        numeric && "text-right tabular-nums",
        mono && "font-mono text-xs break-all",
        className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}
