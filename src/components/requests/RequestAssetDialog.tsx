interface RequestAssetDialogProps {
  assetId: string;
  assetName: string;
  assetNumber?: string | null;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "ghost" | "secondary" | "destructive" | "link";
  triggerSize?: "default" | "sm" | "lg" | "icon" | "icon-lg";
  triggerClassName?: string;
}

export function RequestAssetDialog(_props: RequestAssetDialogProps) {
  return null;
}
