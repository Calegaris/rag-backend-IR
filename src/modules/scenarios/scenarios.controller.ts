import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import {
  ExtractScenariosDto,
  ExtractScenariosResponse,
} from './dto/extract-scenarios.dto';
import { ParseScenarioDto } from './dto/parse-scenario.dto';
import { RunBenchmarkDto } from './dto/run-benchmark.dto';
import {
  StructureScenarioDto,
  StructureScenarioResponse,
} from './dto/structure-scenario.dto';
import { ValidateScenarioDto } from './dto/validate-scenario.dto';
import { ScenarioStructure } from './parser/parser.types';
import { ScenariosService } from './scenarios.service';
import {
  BenchmarkService,
  BenchmarkSuiteReport,
} from './services/benchmark.service';
import {
  ExperimentRunSummary,
  ExperimentService,
} from './services/experiment.service';
import { ValidationReport } from './validator/validator.types';

@Controller('scenarios')
export class ScenariosController {
  constructor(
    private readonly scenariosService: ScenariosService,
    private readonly benchmarkService: BenchmarkService,
    private readonly experimentService: ExperimentService,
  ) {}

  @Post('parse')
  @HttpCode(HttpStatus.OK)
  parse(@Body() dto: ParseScenarioDto): ScenarioStructure {
    return this.scenariosService.parse(dto);
  }

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  async validate(
    @Body() dto: ValidateScenarioDto,
    @Headers('x-llm-api-key') apiKeyOverride?: string,
    @Headers('x-llm-provider') providerOverride?: string,
    @Headers('x-llm-model') modelOverride?: string,
  ): Promise<ValidationReport> {
    return this.scenariosService.validate(dto, {
      apiKeyOverride,
      providerOverride,
      modelOverride,
    });
  }

  @Get('validations')
  @HttpCode(HttpStatus.OK)
  async getValidations(@Query('limit') limit?: string) {
    const parsedLimit = limit !== undefined ? Number(limit) : undefined;
    return this.scenariosService.getValidations(
      parsedLimit && !Number.isNaN(parsedLimit) ? parsedLimit : undefined,
    );
  }

  @Post('benchmark')
  @HttpCode(HttpStatus.OK)
  async runBenchmark(
    @Body() dto: RunBenchmarkDto = {},
    @Headers('x-llm-api-key') apiKeyOverride?: string,
    @Headers('x-llm-provider') providerOverride?: string,
    @Headers('x-llm-model') modelOverride?: string,
  ): Promise<BenchmarkSuiteReport> {
    return this.benchmarkService.runBenchmark(dto, {
      apiKeyOverride,
      providerOverride,
      modelOverride,
    });
  }

  // ============================================
  // REPRODUCIBLE EXPERIMENT RUNS & EXPORTS
  // ============================================

  @Get('experiments')
  async listExperiments(
    @Query('limit') limit?: string,
  ): Promise<ExperimentRunSummary[]> {
    const parsedLimit = limit !== undefined ? Number(limit) : undefined;
    return this.experimentService.listExperimentRuns(
      parsedLimit && !Number.isNaN(parsedLimit) ? parsedLimit : 30,
    );
  }

  @Get('experiments/:id')
  async getExperiment(@Param('id') id: string) {
    return this.experimentService.getExperimentRun(id);
  }

  @Delete('experiments/:id')
  async deleteExperiment(
    @Param('id') id: string,
  ): Promise<{ deletedId: string }> {
    return this.experimentService.deleteExperimentRun(id);
  }

  @Get('experiments/:id/export')
  async exportExperiment(
    @Param('id') id: string,
    @Query('format') format: string = 'json',
    @Res() res: Response,
  ) {
    const run = await this.experimentService.getExperimentRun(id);
    const normalized = String(format).toLowerCase().trim();

    if (normalized === 'csv-scenarios') {
      const csv = this.experimentService.buildCsvScenarios(run);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="experimento-${run.id}-escenarios.csv"`,
      );
      return res.send(csv);
    }

    if (normalized === 'csv-defects') {
      const csv = this.experimentService.buildCsvDefects(run);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="experimento-${run.id}-defectos.csv"`,
      );
      return res.send(csv);
    }

    if (normalized === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="experimento-${run.id}.json"`,
      );
      return res.send(JSON.stringify(run, null, 2));
    }

    throw new BadRequestException(
      'Formato no soportado. Usar: json, csv-scenarios o csv-defects.',
    );
  }

  @Post('extract')
  @HttpCode(HttpStatus.OK)
  async extract(
    @Body() dto: ExtractScenariosDto,
    @Headers('x-llm-api-key') apiKeyOverride?: string,
    @Headers('x-llm-provider') providerOverride?: string,
    @Headers('x-llm-model') modelOverride?: string,
  ): Promise<ExtractScenariosResponse> {
    return this.scenariosService.extract(dto, {
      apiKeyOverride,
      providerOverride,
      modelOverride,
    });
  }

  @Post('structure')
  @HttpCode(HttpStatus.OK)
  async structure(
    @Body() dto: StructureScenarioDto,
    @Headers('x-llm-api-key') apiKeyOverride?: string,
    @Headers('x-llm-provider') providerOverride?: string,
    @Headers('x-llm-model') modelOverride?: string,
  ): Promise<StructureScenarioResponse> {
    return this.scenariosService.structure(dto, {
      apiKeyOverride,
      providerOverride,
      modelOverride,
    });
  }
}
