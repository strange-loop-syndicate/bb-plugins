import { experimental_copyToClipboard } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";

export async function copyText(text: string, successLabel: string): Promise<void> {
  const ok = await experimental_copyToClipboard({ text });
  if (ok) {
    toast.success(successLabel);
  } else {
    toast.error("Could not copy to clipboard.");
  }
}
