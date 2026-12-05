export interface TrialState {
  brief: string;
  turns: { question: string; answer?: string }[];
  result?: {
    title: string;
    requirements: { text: string; questionNumber: number }[];
    code: string;
  };
}

export const TRIAL_BRIEF_LIMIT = 800;
export const TRIAL_ANSWER_LIMIT = 480;

export interface TrialClaim {
  trialId: string;
  client: string;
  step: number;
  value: string;
  attempt: number;
  now: number;
  hold: number;
  enabled: boolean;
  owner: string;
}
