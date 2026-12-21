export const AI_EVAL_MODELS = { astra: 'gpt-6.3-astra', sol: 'gpt-6.2-sol' } as const

export function getAiEvalModelKey(model: string | null): keyof typeof AI_EVAL_MODELS | null {
  const id = model?.replace(/-\d{4}-\d{2}-\d{2}$/, '')
  if (id === AI_EVAL_MODELS.astra) return 'astra'
  if (id === AI_EVAL_MODELS.sol) return 'sol'
  return null
}
