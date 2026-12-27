import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  CodeQualityResultJSONSchema,
  CodeQualityResultSchema,
  RefactoringSuggestionJSONSchema,
  RefactoringSuggestionSchema,
  ReviewReportJSONSchema,
  ReviewReportSchema,
  TestCoverageResultJSONSchema,
  TestCoverageResultSchema
} from '../src/types/index.js';
import { createReport } from './fixtures.js';

const review = () => createReport().fileReviews[0]!;

const cases = [
  { name: 'CodeQualityResult', schema: CodeQualityResultSchema, json: CodeQualityResultJSONSchema, valid: () => review().codeQuality },
  { name: 'TestCoverageResult', schema: TestCoverageResultSchema, json: TestCoverageResultJSONSchema, valid: () => review().testCoverage },
  { name: 'RefactoringSuggestion', schema: RefactoringSuggestionSchema, json: RefactoringSuggestionJSONSchema, valid: () => review().refactorings },
  { name: 'ReviewReport', schema: ReviewReportSchema, json: ReviewReportJSONSchema, valid: createReport }
];

describe.each(cases)('$name schema', ({ schema, json, valid }) => {
  it('accepts valid data unchanged', () => {
    expect(schema.parse(valid())).toEqual(valid());
  });

  it('requires every field', () => {
    for (const field of Object.keys(valid())) {
      const data: Record<string, unknown> = { ...valid() };
      delete data[field];
      expect(() => schema.parse(data), `without "${field}"`).toThrow(ZodError);
    }
  });

  it.each([null, undefined, 'text', []])('rejects %j', value => {
    expect(() => schema.parse(value)).toThrow(ZodError);
  });

  it('removes unknown fields', () => {
    expect(schema.parse({ ...valid(), extra: true })).not.toHaveProperty('extra');
  });

  it('exports a JSON Schema with the same required fields', () => {
    expect(json).toMatchObject({ type: 'object', additionalProperties: false });
    expect([...(json.required as string[])].sort()).toEqual(Object.keys(valid()).sort());
    expect(Object.keys(json.properties as object).sort()).toEqual(Object.keys(valid()).sort());
    // The SDK sends the schema as JSON, so nothing may get lost in serialization
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
  });
});

describe('Invalid values', () => {
  it('rejects unknown enum values', () => {
    const { codeQuality, testCoverage, refactorings } = review();
    const issue = codeQuality.issues[0]!;
    const gap = testCoverage.untestedPaths[0]!;
    const suggestion = refactorings.suggestions[0]!;
    const quality = (change: object) => CodeQualityResultSchema.safeParse({ ...codeQuality, issues: [{ ...issue, ...change }] });
    const coverage = (change: object) => TestCoverageResultSchema.safeParse({ ...testCoverage, untestedPaths: [{ ...gap, ...change }] });
    const refactoring = (change: object) => RefactoringSuggestionSchema.safeParse({ ...refactorings, suggestions: [{ ...suggestion, ...change }] });

    expect(quality({}).success).toBe(true);
    expect(quality({ severity: 'urgent' }).success).toBe(false);
    expect(quality({ category: 'other' }).success).toBe(false);
    expect(coverage({}).success).toBe(true);
    expect(coverage({ type: 'method' }).success).toBe(false);
    expect(coverage({ priority: 'info' }).success).toBe(false);
    expect(refactoring({}).success).toBe(true);
    expect(refactoring({ type: 'extract-class' }).success).toBe(false);
    expect(refactoring({ impact: 'critical' }).success).toBe(false);
  });

  it('rejects wrong types and says where they are', () => {
    const report = createReport();
    (report.fileReviews[0]!.codeQuality.issues[0] as { line: unknown }).line = '12';
    const result = ReviewReportSchema.safeParse(report);
    expect(result.error?.issues[0]?.path).toEqual(['fileReviews', 0, 'codeQuality', 'issues', 0, 'line']);
  });
});

describe('Edge cases', () => {
  it('accepts empty arrays', () => {
    const { codeQuality, testCoverage, refactorings } = review();
    expect(CodeQualityResultSchema.safeParse({ ...codeQuality, issues: [] }).success).toBe(true);
    expect(TestCoverageResultSchema.safeParse({ ...testCoverage, testFiles: [], untestedPaths: [] }).success).toBe(true);
    expect(RefactoringSuggestionSchema.safeParse({ ...refactorings, suggestions: [] }).success).toBe(true);
    expect(ReviewReportSchema.safeParse({ ...createReport(), fileReviews: [], recommendations: [] }).success).toBe(true);
  });

  it.each([[0, true], [100, true], [50.5, true], [-1, false], [101, false], [NaN, false]])(
    'score %d: accepted = %s',
    (score, accepted) => {
      expect(CodeQualityResultSchema.safeParse({ ...review().codeQuality, overallScore: score }).success).toBe(accepted);
      expect(TestCoverageResultSchema.safeParse({ ...review().testCoverage, coverageEstimate: score }).success).toBe(accepted);
    }
  );

  it('accepts any agent names in agentVersions, but only text versions', () => {
    const withVersions = (agentVersions: unknown) =>
      ReviewReportSchema.safeParse({ ...createReport(), metadata: { ...createReport().metadata, agentVersions } }).success;
    expect(withVersions({})).toBe(true);
    expect(withVersions({ anything: '2.0' })).toBe(true);
    expect(withVersions({ anything: 2 })).toBe(false);
  });
});

describe('JSON Schema details', () => {
  it('keeps score limits, enums and nested required fields', () => {
    expect(CodeQualityResultJSONSchema).toMatchObject({
      properties: {
        overallScore: { type: 'number', minimum: 0, maximum: 100 },
        issues: {
          type: 'array',
          items: {
            required: ['line', 'severity', 'category', 'description', 'suggestion'],
            properties: { severity: { enum: ['critical', 'high', 'medium', 'low', 'info'] } }
          }
        }
      }
    });
  });

  it('contains the subagent schemas inside the report schema', () => {
    const properties = (ReviewReportJSONSchema as any).properties.fileReviews.items.properties;
    const { $schema: _q, ...quality } = CodeQualityResultJSONSchema;
    const { $schema: _t, ...coverage } = TestCoverageResultJSONSchema;
    const { $schema: _r, ...refactoring } = RefactoringSuggestionJSONSchema;
    expect(properties).toMatchObject({ codeQuality: quality, testCoverage: coverage, refactorings: refactoring });
  });
});
