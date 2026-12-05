import { useMemo } from "react";
import type { MockupVersion } from "@/types";
import { previewDocument, trialPreviewDocument } from "@/lib/preview-document";

export default function LivePreview({
  code,
  colorScheme,
  trial = false,
}: {
  code: string;
  colorScheme?: MockupVersion["mockupData"]["colorScheme"];
  trial?: boolean;
}) {
  const document = useMemo(
    () => trial ? trialPreviewDocument(code) : previewDocument(code, colorScheme),
    [code, colorScheme, trial],
  );
  return (
    <iframe
      title="Interactive prototype preview"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={document}
      className="h-full min-h-[540px] w-full border-0 bg-white"
    />
  );
}
