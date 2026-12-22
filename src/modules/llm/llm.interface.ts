export interface GenerateStructuredOptions {
  systemPrompt: string;
  userPrompt: string;
  jsonSchema?: object;
  apiKeyOverride?: string;
  modelOverride?: string;
  temperature?: number;
}

export interface LLMExecutionMeta {
  providerName: string;
  requestedModel: string;
  actualModel: string;
  fallbackAttempts: number;
  latencyMs: number;
  temperature: number;
}

export interface LLMGenerationResult<T> {
  data: T;
  meta: LLMExecutionMeta;
}

export interface ILLMProvider {
  readonly providerName: string;
  generateStructured<T>(options: GenerateStructuredOptions): Promise<T>;
  generateStructuredWithMeta?<T>(
    options: GenerateStructuredOptions,
  ): Promise<LLMGenerationResult<T>>;
}

export async function callStructuredWithMeta<T>(
  provider: ILLMProvider,
  options: GenerateStructuredOptions,
  fallbackRequestedModel: string,
): Promise<LLMGenerationResult<T>> {
  if (typeof provider.generateStructuredWithMeta === 'function') {
    return provider.generateStructuredWithMeta<T>(options);
  }

  const start = Date.now();
  const data = await provider.generateStructured<T>(options);
  const requestedModel = options.modelOverride || fallbackRequestedModel;

  return {
    data,
    meta: {
      providerName: provider.providerName,
      requestedModel,
      actualModel: requestedModel,
      fallbackAttempts: 0,
      latencyMs: Math.max(0, Date.now() - start),
      temperature: options.temperature ?? 0.1,
    },
  };
}
