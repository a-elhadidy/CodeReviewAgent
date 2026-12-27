import { describe, expect, it } from 'vitest';
import { ReviewReportSchema, type ReviewReport } from '../src/types/index.js';
import { ReportGenerator } from '../src/utils/report-generator.js';
import { createReport } from './fixtures.js';

const generator = new ReportGenerator();

describe('ReportGenerator', () => {
  it('writes JSON that matches the schema', () => {
    expect(ReviewReportSchema.parse(JSON.parse(generator.generateJSONReport(createReport())))).toEqual(createReport());
  });

  it.each([
    ['Markdown', (report: ReviewReport) => generator.generateMarkdownReport(report)],
    ['HTML', (report: ReviewReport) => generator.generateHTMLReport(report)]
  ])('writes every finding with its details as %s', (_, generate) => {
    const report = createReport();
    const { codeQuality, testCoverage, refactorings } = report.fileReviews[0]!;
    codeQuality.issues = Array.from({ length: 12 }, (_, i) => ({ ...codeQuality.issues[0]!, line: 100 + i }));
    testCoverage.untestedPaths[0]!.suggestedTest = 'expect(find(1)).toBe(2);';
    const output = generate(report);

    for (const { line } of codeQuality.issues) expect(output).toContain(`src/a.ts:${line}`);
    for (const text of [
      '71', 'https://github.com/octocat/hello/pull/1', 'Fix the injection', 'SQL injection', 'Use placeholders',
      'find (line 14)', 'expect(find(1)).toBe(2);', refactorings.suggestions[0]!.before, refactorings.suggestions[0]!.after,
      codeQuality.summary, testCoverage.summary, refactorings.summary
    ]) {
      expect(output).toContain(text);
    }
    expect(output).not.toMatch(/undefined|\[object Object\]|NaN/);
  });

  it('keeps code with backticks and tags readable in Markdown', () => {
    const report = createReport();
    const review = report.fileReviews[0]!;
    review.refactorings.suggestions[0]!.after = 'const fence = "```";';
    review.codeQuality.issues[0]!.description = 'Outputs <script>, see `a < b`';
    const markdown = generator.generateMarkdownReport(report);
    expect(markdown).toContain('````ts\n   const fence = "```";\n   ````');
    expect(markdown).toContain('Outputs &lt;script>, see `a < b`');
  });

  it('shows unmarked code in suggestions as a code block', () => {
    const report = createReport();
    report.fileReviews[0]!.codeQuality.issues[0]!.suggestion =
      'Use a placeholder:\n\nconst p = `%${x}%`;\nconst r: Array<Row> = run(p);\n\nThen test `run`.';
    expect(generator.generateMarkdownReport(report)).toContain(
      '   ```\n   const p = `%${x}%`;\n   const r: Array<Row> = run(p);\n   ```\n\n   Then test `run`.'
    );
    expect(generator.generateHTMLReport(report)).toContain(
      '<pre><code>const p = `%${x}%`;\nconst r: Array&lt;Row&gt; = run(p);</code></pre>\n\nThen test <code>run</code>.'
    );
  });

  it.each([
    ['a sentence that ends with code', 'Validate it first: if (!ok) throw new Error();', 0],
    ['a sentence directly above code', 'Validate it first:\nif (!ok) throw new Error();', 1]
  ])('handles %s', (_, suggestion, codeBlocks) => {
    const report = createReport();
    const blocks = () => generator.generateHTMLReport(report).split('<pre>').length;
    const before = blocks();
    report.fileReviews[0]!.codeQuality.issues[0]!.suggestion = suggestion;
    expect(blocks() - before).toBe(codeBlocks);
  });

  it('escapes findings in the HTML report', () => {
    const report = createReport();
    report.recommendations[0]!.description = 'Escape <script>alert(1)</script> & co';
    report.fileReviews[0]!.refactorings.suggestions[0]!.before = '<script>alert(2)</script>';
    const html = generator.generateHTMLReport(report);
    expect(html).toContain('Escape &lt;script&gt;alert(1)&lt;/script&gt; &amp; co');
    expect(html).not.toContain('<script>');
  });
});
