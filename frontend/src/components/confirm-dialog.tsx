import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export interface Confirmation {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <Card size="sm" className="w-full max-w-md">
        <CardHeader className="pb-0">
          <span className="text-sm font-semibold">{confirmation.title}</span>
        </CardHeader>
        <CardContent className="space-y-4 pt-3">
          <p className="text-sm text-muted-foreground">
            {confirmation.message}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                onClose();
                confirmation.onConfirm();
              }}
            >
              {confirmation.confirmLabel}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
