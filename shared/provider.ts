// `paseo ls` prints the runtime model when there is one, so a proposal can name either the
// configured model or the one the provider reported. Changing an agent's model updates both.
export function matchesProvider(
  agent: { provider: string; model?: string | null; runtimeInfo?: { model?: string | null } },
  provider: string,
) {
  return [
    agent.provider,
    ...[agent.model, agent.runtimeInfo?.model]
      .filter((model) => model)
      .map((model) => agent.provider + "/" + model),
  ].includes(provider);
}
