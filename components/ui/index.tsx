// The app's UI kit. One import path for every screen:
//   import { Button, Card, Input } from "@/components/ui";
// Rules for using these are in DESIGN.md at the repository root.
export { Button, buttonVariants, type ButtonProps, type ButtonSize, type ButtonVariant } from "./button";
export { Badge, badgeVariants } from "./badge";
export { Card, CardHeader, Section } from "./card";
export { Input, SearchInput, Select, Textarea } from "./field";
export { Avatar, AvatarStack, MemberIdentity, avatarHue, avatarInitials, type AvatarProps } from "./avatar";
export { Alert, EmptyState, ErrorState, PageSkeleton, ProgressBar, Skeleton, Spinner } from "./feedback";
export { PageHeader, StatCard, Tabs } from "./layout";
export { Table } from "./table";
export { ActionMenu, Modal } from "./modal";
export { LocalTime } from "./local-time";
export { ConfirmDialog, ConfirmProvider, useConfirm, type ConfirmDialogProps } from "./confirm-dialog";
export { ErrorScreen } from "./error-screen";
export { QuickChoices, QuickSheet, type QuickForm, type QuickSheetProps, type QuickStep } from "./quick-sheet";
export { PeoplePicker, type PeoplePickerProps, type PickerGroup, type PickerPerson } from "./people-picker";
