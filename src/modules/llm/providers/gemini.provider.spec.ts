import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { GeminiProvider } from './gemini.provider';
import { GoogleGenAI } from '@google/genai';

jest.mock('@google/genai');

describe('GeminiProvider', () => {
  let provider: GeminiProvider;
  let mockConfigService: Partial<ConfigService>;
  let mockGenerateContent: jest.Mock;

  beforeEach(async () => {
    mockGenerateContent = jest.fn();
    (GoogleGenAI as unknown as jest.Mock).mockImplementation((opts: any) => ({
      models: {
        generateContent: mockGenerateContent,
      },
      _opts: opts,
    }));

    mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'llm.apiKey') return 'AIzaSyStandardKey123';
        if (key === 'llm.model') return 'gemini-3.6-flash';
        if (key === 'llm.temperature') return 0.1;
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GeminiProvider,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    provider = module.get<GeminiProvider>(GeminiProvider);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('debe estar definido', () => {
    expect(provider).toBeDefined();
    expect(provider.providerName).toBe('gemini');
  });

  it('debe inicializar GoogleGenAI estándar con keys regulares de Google AI Studio', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ ok: true }),
    });

    const res = await provider.generateStructured<{ ok: boolean }>({
      systemPrompt: 'System',
      userPrompt: 'User',
      apiKeyOverride: 'AIzaSyNormalKey',
    });

    expect(res).toEqual({ ok: true });
    expect(GoogleGenAI).toHaveBeenCalledWith({ apiKey: 'AIzaSyNormalKey' });
  });

  it('debe inicializar GoogleGenAI con { apiKey } independientemente del prefijo de la key', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ ok: true }),
    });

    const res = await provider.generateStructured<{ ok: boolean }>({
      systemPrompt: 'System',
      userPrompt: 'User',
      apiKeyOverride: 'AQ.Ab8RN6ILZZhfNP6whZbSSso9zEfGoq7DKD7I6Fs0uFhcZad-vwQUI',
    });

    expect(res).toEqual({ ok: true });
    expect(GoogleGenAI).toHaveBeenCalledWith({
      apiKey: 'AQ.Ab8RN6ILZZhfNP6whZbSSso9zEfGoq7DKD7I6Fs0uFhcZad-vwQUI',
    });
  });

  it('debe sanitizar bloques markdown (```json ... ```) antes de parsear', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: '```json\n{\n  "sanitized": true\n}\n```',
    });

    const res = await provider.generateStructured<{ sanitized: boolean }>({
      systemPrompt: 'System',
      userPrompt: 'User',
    });

    expect(res).toEqual({ sanitized: true });
  });

  it('debe reintentar automáticamente con el siguiente modelo del pool ante errores 503, 429, 404 o 400', async () => {
    const error503 = new Error('Service Unavailable') as any;
    error503.status = 503;

    mockGenerateContent
      .mockRejectedValueOnce(error503)
      .mockResolvedValueOnce({
        text: JSON.stringify({ fallbackSuccess: true }),
      });

    const res = await provider.generateStructured<{ fallbackSuccess: boolean }>({
      systemPrompt: 'System',
      userPrompt: 'User',
      modelOverride: 'gemini-3.6-flash',
    });

    expect(res).toEqual({ fallbackSuccess: true });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(mockGenerateContent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ model: 'gemini-3.6-flash' }),
    );
    expect(mockGenerateContent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: 'gemini-3.5-flash-lite' }),
    );
  });

  it('debe adaptar la llamada para modelos gemma- concatenando prompts y omitiendo responseMimeType', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ gemmaSuccess: true }),
    });

    const res = await provider.generateStructured<{ gemmaSuccess: boolean }>({
      systemPrompt: 'System instruction here',
      userPrompt: 'User prompt here',
      modelOverride: 'gemma-4-31b-it',
    });

    expect(res).toEqual({ gemmaSuccess: true });
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemma-4-31b-it',
      contents: 'System instruction here\n\nUser prompt here',
      config: {
        temperature: 0.1,
      },
    });
  });

  it('debe lanzar excepción si no hay API key configurada', async () => {
    (mockConfigService.get as jest.Mock).mockReturnValue(null);
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    await expect(
      provider.generateStructured({
        systemPrompt: 'Sys',
        userPrompt: 'Usr',
      }),
    ).rejects.toThrow('Gemini API Key no configurada');

    if (prevKey) process.env.GEMINI_API_KEY = prevKey;
  });

  it('debe lanzar excepción descriptiva si el modelo devuelve un JSON inválido', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Texto no JSON de respuesta',
    });

    await expect(
      provider.generateStructured({
        systemPrompt: 'Sys',
        userPrompt: 'Usr',
        apiKeyOverride: 'test-key',
      }),
    ).rejects.toThrow('La respuesta del modelo Gemini');
  });

  it('debe reportar requestedModel, actualModel y fallbackAttempts cuando ocurre fallback', async () => {
    mockGenerateContent
      .mockRejectedValueOnce({ status: 429, message: 'RESOURCE_EXHAUSTED' })
      .mockResolvedValueOnce({
        text: JSON.stringify({ ok: true }),
      });

    const result = await provider.generateStructuredWithMeta<{ ok: boolean }>({
      systemPrompt: 'Sys',
      userPrompt: 'Usr',
      modelOverride: 'gemini-3.6-flash',
    });

    expect(result.data).toEqual({ ok: true });
    expect(result.meta.providerName).toBe('gemini');
    expect(result.meta.requestedModel).toBe('gemini-3.6-flash');
    expect(result.meta.actualModel).not.toBe('gemini-3.6-flash');
    expect(result.meta.fallbackAttempts).toBe(1);
    expect(result.meta.latencyMs).toBeGreaterThanOrEqual(0);
  });
});
