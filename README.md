# Protosynthetic

A prototype that turns an ambiguous design brief into structured requirements and interface concepts through a branching interview.

- **Prepared public sample:** https://protosynthetic.vercel.app/demo
- **Case study:** https://www.jackolivercrawford.com/projects/protosynthetic

## What it does

You start with a brief. Protosynthetic asks questions about it, and each answer opens the next questions in a tree, so the requirements grow out of the brief rather than a fixed form. The prototype explored breadth-first and depth-first questioning, suggested answers, version comparison and live previews, and it generates interface concepts from the finished requirements.

The prepared example at `/demo` opens a saved interview with requirements, two prototype versions and code. The public trial at `/trial` accepts a brief and asks three adaptive questions. Each resulting requirement points back to its answer. Visitors can try the resulting prototype in an isolated preview. The longer editor at `/create` uses an access code.

## How it was built

Designed and built by Jack Crawford in three weeks in February 2025, with revisions in October 2025. The prepared public sample was added in September 2026. It is a prototype, not a commercial product.

## Stack

- Next.js 15 (App Router), React 19 and TypeScript
- OpenAI and Anthropic SDKs for server-side generation
- Tailwind CSS and DaisyUI for the generated previews

## Project layout

- `app/create`, `app/qna` and `app/preview`: the interview, from brief to questions to previews
- `app/demo`: the prepared public sample, built from `lib/demo`
- `app/api`: server routes that generate questions, update and simplify requirements, process uploaded reference files and generate mockups, plus the access check
- `lib/provider.ts` and `lib/access.ts`: the model client and the access gate
- `tests/`: unit tests and Playwright browser tests

## Running it locally

```bash
npm install
npm run dev   # http://localhost:5000
```

The prepared sample works without provider credentials. The private editor accepts the following local configuration:

- `ANTHROPIC_API_KEY`
- `PROTOSYNTHETIC_ACCESS_CODE`: the access code, at least 32 characters

Other scripts: `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:browser`.

Preview and Production use `PROTOSYNTHETIC_DIRECT_OPENAI=1` and the server-side secret `PROTOSYNTHETIC_TRIAL_OPENAI_API_KEY` to call GPT-4.1 mini directly. Both environments bind `BLOB_READ_WRITE_TOKEN` to the same private Vercel Blob store so the public trial has one $25 monthly AI allowance. Conditional writes protect the shared ledger and each visitor’s active step across function instances. The app reserves before generation and reconciles confirmed usage afterward. The prepared example works independently of the provider and budget.
