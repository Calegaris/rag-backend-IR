import {
  ExperimentService,
  resolveEvaluationMode,
} from './experiment.service';

describe('ExperimentService', () => {
  const service = new ExperimentService({} as any);

  it('should resolve evaluationMode with backward compatibility for enableSemantic', () => {
    expect(resolveEvaluationMode('LLM_NO_RAG', true)).toBe('LLM_NO_RAG');
    expect(resolveEvaluationMode('DETERMINISTIC_ONLY', true)).toBe(
      'DETERMINISTIC_ONLY',
    );
    expect(resolveEvaluationMode(undefined, false)).toBe('DETERMINISTIC_ONLY');
    expect(resolveEvaluationMode(undefined, true)).toBe('HYBRID_RAG');
    expect(resolveEvaluationMode(undefined, undefined)).toBe('HYBRID_RAG');
  });

  it('should generate RFC-4180 CSV with UTF-8 BOM for scenarios and defects', () => {
    const sampleRun = {
      id: 'exp-123',
      createdAt: new Date('2026-12-21T22:00:00.000Z'),
      label: 'Ablación Juzgado',
      evaluationMode: 'HYBRID_RAG',
      knowledgeBaseName: 'Corpus Base (Hadad / Calegari)',
      projectName: 'Gestión de Documentos en Juzgado',
      llmProvider: 'gemini',
      requestedModel: 'gemini-3.6-flash',
      actualModel: 'gemini-3.5-flash-lite',
      fallbackAttempts: 1,
      resultsJson: {
        scenarios: [
          {
            scenarioNumber: 1,
            title: 'CARGAR DOCUMENTACIÓN',
            type: 'Particular',
            isValid: false,
            summary: {
              syntaxErrorsCount: 1,
              structuralErrorsCount: 0,
              warningsCount: 1,
              semanticIssuesCount: 1,
            },
            ragContextUsed: {
              marcoTeoricoChunks: 6,
              lelSymbols: ['Escribiente', 'Documento'],
            },
            executionTimeMs: 420,
            validations: {
              deterministic: [
                {
                  ruleId: 'CHK-16-VERBOS-DEBILES',
                  severity: 'ERROR',
                  field: 'Episodios',
                  line: 1,
                  message: 'Contiene verbo débil "puede", revisar.',
                  suggestion: 'Usar presente indicativo.',
                },
              ],
              semantic: [
                {
                  code: 'SEM_WHAT_VS_HOW',
                  severity: 'WARNING',
                  component: 'EPISODIOS',
                  episodeNumber: 2,
                  ragReference: 'Marco Teórico: Qué vs Cómo',
                  message: 'Menciona detalle de UI.',
                  suggestion: 'Describir interacción funcional.',
                },
              ],
            },
          },
        ],
      },
    };

    const scenariosCsv = service.buildCsvScenarios(sampleRun);
    expect(scenariosCsv.startsWith('\uFEFF')).toBe(true);
    expect(scenariosCsv).toContain('gemini-3.5-flash-lite');
    expect(scenariosCsv).toContain('HYBRID_RAG');
    expect(scenariosCsv).toContain('CARGAR DOCUMENTACIÓN');

    const defectsCsv = service.buildCsvDefects(sampleRun);
    expect(defectsCsv.startsWith('\uFEFF')).toBe(true);
    expect(defectsCsv).toContain('CHK-16-VERBOS-DEBILES');
    expect(defectsCsv).toContain('"Contiene verbo débil ""puede"", revisar."');
    expect(defectsCsv).toContain('SEM_WHAT_VS_HOW');
    expect(defectsCsv).toContain('Marco Teórico: Qué vs Cómo');
  });
});
