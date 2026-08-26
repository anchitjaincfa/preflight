// src/components/ui — the shared primitives. This barrel is the public
// entrypoint: import from "@/components/ui", never from a file inside it.

export { cn, type ClassValue } from "./cn";

export {
  Button,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from "./Button";
export {
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  type CardBodyProps,
  type CardHeaderProps,
  type CardProps,
} from "./Card";
export { Badge, type BadgeProps, type BadgeSize, type BadgeTone } from "./Badge";
export { Chip, type ChipProps } from "./Chip";
export {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type TableCellProps,
  type TableHeaderCellProps,
  type TableProps,
  type TableRowProps,
} from "./Table";
export { EmptyState, type EmptyStateProps } from "./EmptyState";
export {
  Skeleton,
  SkeletonText,
  type SkeletonProps,
  type SkeletonTextProps,
} from "./Skeleton";
export { Alert, type AlertProps, type AlertTone } from "./Alert";
export { Field, type FieldControlProps, type FieldProps } from "./Field";
export { CONTROL_BASE, Input, type InputProps } from "./Input";
export { Textarea, type TextareaProps } from "./Textarea";
export { Select, type SelectOption, type SelectProps } from "./Select";
export { Toggle, type ToggleProps } from "./Toggle";
export {
  TabPanel,
  Tabs,
  tabId,
  tabPanelId,
  type TabItem,
  type TabPanelProps,
  type TabsProps,
} from "./Tabs";
export { Tooltip, type TooltipProps } from "./Tooltip";
export { ProgressBar, type ProgressBarProps } from "./ProgressBar";
export { Stat, type StatProps } from "./Stat";
export { CopyButton, type CopyButtonProps } from "./CopyButton";
export { ScoreRing, type ScoreRingProps, type ScoreRingSize } from "./ScoreRing";
export {
  CoverageBar,
  coverageLevel,
  isProvisional,
  type CoverageBarProps,
  type CoverageLevel,
} from "./CoverageBar";
export {
  EvidenceBlock,
  formatObservedAt,
  type EvidenceBlockProps,
} from "./EvidenceBlock";
export { DemoDataBadge, type DemoDataBadgeProps } from "./DemoDataBadge";
