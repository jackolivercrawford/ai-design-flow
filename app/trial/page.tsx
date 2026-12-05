import type { Metadata } from "next";
import PublicFrame from "@/components/PublicFrame";
import Trial from "@/components/Trial";
import { TRIAL_MODEL } from "@/lib/provider";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Live trial · Protosynthetic",
  description: "Turn your own brief and three answers into requirements and a working prototype.",
};

export default function TrialPage() {
  const provider = TRIAL_MODEL.startsWith("gpt-") ? "OpenAI" : "Anthropic";
  return (
    <PublicFrame page="trial">
      <Trial provider={provider} />
    </PublicFrame>
  );
}
