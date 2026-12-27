import type { ReviewReport } from '../types/report-types.js';

type FileReview = ReviewReport['fileReviews'][number];

/** Findings quote code from the reviewed PR, so they must never be treated as HTML */
const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Lines that start like a sentence: a capitalized word followed by a space */
const isProse = (line: string): boolean => /^[A-Z][a-z]*\s/.test(line);

/**
 * Agents often put code in a suggestion without marking it as code. Fence the lines of a
 * paragraph that look like statements, so that their line breaks and backticks survive.
 */
const fenceCode = (text: string): string => {
  if (text.includes('```')) return text;
  return text
    .split(/\n{2,}/)
    .map(paragraph => {
      const lines = paragraph.trimEnd().split('\n');
      const codeStart = lines.findIndex(line => !isProse(line));
      if (codeStart === -1 || !/[;{}]$/.test(paragraph.trimEnd())) return paragraph;
      const code = `\`\`\`\n${lines.slice(codeStart).join('\n')}\n\`\`\``;
      return codeStart === 0 ? code : `${lines.slice(0, codeStart).join('\n')}\n\n${code}`;
    })
    .join('\n\n');
};

/** Split text into prose (even positions) and Markdown code (odd positions) */
const splitCode = (text: string): string[] => fenceCode(text).split(/(```[\s\S]*?```|`[^`\n]+`)/);

/** Escape text for HTML, and show Markdown code as code */
const toHtml = (text: string): string =>
  splitCode(text)
    .map((part, index) => {
      if (index % 2 === 0) return escapeHtml(part);
      const block = /^```[\w-]*\n([\s\S]*?)\n?```$/.exec(part);
      return block ? htmlCode(block[1] ?? '') : `<code>${escapeHtml(part.replace(/^`+|`+$/g, ''))}</code>`;
    })
    .join('');

const htmlCode = (code: string): string => `<pre><code>${escapeHtml(code)}</code></pre>`;

/** Escape "<" outside of code, because Markdown viewers would hide text like <script> as a tag */
const toMarkdown = (text: string): string =>
  splitCode(text)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/</g, '&lt;')))
    .join('');

/** Fenced code block. The fence is longer than any run of backticks inside the code. */
const markdownCode = (code: string, language: string): string => {
  const longestRun = Math.max(0, ...(code.match(/`+/g) ?? []).map(run => run.length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}${language}\n${code}\n${fence}`;
};

/** Indent text so that it stays inside a numbered list item */
const indent = (text: string): string => text.replace(/\n(?=[^\n])/g, '\n   ');

const numbered = (items: string[]): string =>
  items.map((item, index) => `${index + 1}. ${indent(item)}`).join('\n\n') || 'None found.';

const languageOf = (file: string): string => /\.(\w+)$/.exec(file)?.[1] ?? '';

const formatDuration = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const pullRequestUrl = ({ owner, repo, number }: ReviewReport['pullRequest']): string =>
  `https://github.com/${owner}/${repo}/pull/${number}`;

/**
 * Report Generator
 * Converts ReviewReport to various output formats (Markdown, HTML, JSON)
 */
export class ReportGenerator {
  /**
   * Generate a Markdown report for PR comments
   */
  generateMarkdownReport(report: ReviewReport): string {
    const { pullRequest, summary, recommendations, fileReviews, metadata } = report;

    const formattedRecs = recommendations.map((rec, idx) => {
      const emoji = {
        critical: '🚨',
        high: '⚠️',
        medium: '📝',
        low: '💡'
      }[rec.priority];

      return `${idx + 1}. ${emoji} **${rec.category}** (${rec.priority}): ${indent(toMarkdown(rec.description))}
   - Files: ${rec.files.map(file => `\`${file}\``).join(', ')}`;
    }).join('\n\n');

    const formattedFiles = fileReviews.map(review => this.formatFileAsMarkdown(review)).join('\n\n---\n\n');

    return `# 🔍 Code Review Report

**Pull request:** [${pullRequest.owner}/${pullRequest.repo} #${pullRequest.number}](${pullRequestUrl(pullRequest)})

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | ${summary.overallScore}/100 |
| **Files Reviewed** | ${summary.totalFiles} |
| **Critical Issues** | ${summary.criticalIssues} |
| **High Priority Tests** | ${summary.highPriorityTests} |
| **Refactoring Opportunities** | ${summary.refactoringOpportunities} |

## 🎯 Top Recommendations

${formattedRecs || 'No recommendations at this time.'}

## 📁 File Details

${formattedFiles || 'This pull request changes no code files.'}

---

*Generated at ${metadata.analyzedAt} • Duration: ${formatDuration(metadata.duration)}*
`;
  }

  private formatFileAsMarkdown({ file, codeQuality, testCoverage, refactorings }: FileReview): string {
    const language = languageOf(file);

    const issues = codeQuality.issues.map(issue =>
      `**\`${file}:${issue.line}\`** · **${issue.severity}** · ${issue.category}\n\n` +
      `${toMarkdown(issue.description)}\n\n**Fix:** ${toMarkdown(issue.suggestion)}`
    );
    const testGaps = testCoverage.untestedPaths.map(gap =>
      `**${toMarkdown(gap.location)}** · **${gap.priority}** · ${gap.type}\n\n` +
      `${toMarkdown(gap.reasoning)}\n\n**Suggested test:**\n\n${markdownCode(gap.suggestedTest, language)}`
    );
    const suggestions = refactorings.suggestions.map(suggestion =>
      `**${toMarkdown(suggestion.location)}** · ${suggestion.type} · ${suggestion.impact} impact\n\n` +
      `${toMarkdown(suggestion.description)}\n\n` +
      `**Before:**\n\n${markdownCode(suggestion.before, language)}\n\n` +
      `**After:**\n\n${markdownCode(suggestion.after, language)}\n\n` +
      `**Benefits:** ${toMarkdown(suggestion.benefits)}`
    );

    return `### 📄 \`${file}\`

**Quality Score:** ${codeQuality.overallScore}/100 | **Coverage:** ~${testCoverage.coverageEstimate}% | **Test files:** ${testCoverage.testFiles.map(name => `\`${name}\``).join(', ') || 'none'}

#### Issues (${issues.length})

${toMarkdown(codeQuality.summary)}

${numbered(issues)}

#### Test Gaps (${testGaps.length})

${toMarkdown(testCoverage.summary)}

${numbered(testGaps)}

#### Refactoring Opportunities (${suggestions.length})

${toMarkdown(refactorings.summary)}

${numbered(suggestions)}`;
  }

  /**
   * Generate an HTML report for web display
   */
  generateHTMLReport(report: ReviewReport): string {
    const { pullRequest, summary, recommendations, fileReviews, metadata } = report;
    const title = escapeHtml(`${pullRequest.owner}/${pullRequest.repo} #${pullRequest.number}`);

    const recList = recommendations.map(r => `
      <li class="rec-${r.priority}">
        <span class="priority">[${r.priority.toUpperCase()}]</span>
        <strong>${escapeHtml(r.category)}</strong>: ${toHtml(r.description)}
        <br><small>Files: ${escapeHtml(r.files.join(', '))}</small>
      </li>
    `).join('');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Code Review Report: ${title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      max-width: 1000px;
      margin: 0 auto;
      padding: 24px;
      background: #f8f9fa;
      color: #212529;
    }
    h1 { color: #2c3e50; border-bottom: 3px solid #3498db; padding-bottom: 12px; }
    .summary {
      background: white;
      padding: 24px;
      border-radius: 8px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
      margin: 24px 0;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 16px;
    }
    .metric { text-align: center; }
    .metric-value { font-size: 2em; font-weight: bold; color: #3498db; }
    .metric-label { color: #6c757d; font-size: 0.9em; }
    ul { list-style: none; padding: 0; }
    li { padding: 12px; margin: 8px 0; border-radius: 4px; background: white; }
    .rec-critical { border-left: 4px solid #e74c3c; }
    .rec-high { border-left: 4px solid #f39c12; }
    .rec-medium { border-left: 4px solid #3498db; }
    .rec-low { border-left: 4px solid #27ae60; }
    .priority { font-weight: bold; margin-right: 8px; }
    .rec-critical .priority { color: #e74c3c; }
    .rec-high .priority { color: #f39c12; }
    .rec-medium .priority { color: #3498db; }
    .rec-low .priority { color: #27ae60; }
    .text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0; }
    .meta { color: #6c757d; font-size: 0.9em; }
    h2 { margin-top: 40px; }
    h3 { margin-top: 32px; overflow-wrap: anywhere; }
    code { font-family: Consolas, Menlo, monospace; font-size: 0.9em; background: #eef1f4; padding: 1px 4px; border-radius: 3px; overflow-wrap: anywhere; }
    pre { background: #f1f3f5; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin: 8px 0; overflow-x: auto; white-space: pre; }
    pre code { background: none; padding: 0; overflow-wrap: normal; }
    footer { text-align: center; color: #6c757d; margin-top: 32px; font-size: 0.9em; }
  </style>
</head>
<body>
  <h1>🔍 Code Review Report</h1>
  <p>Pull request: <a href="${escapeHtml(pullRequestUrl(pullRequest))}">${title}</a></p>

  <div class="summary">
    <div class="metric">
      <div class="metric-value">${summary.overallScore}</div>
      <div class="metric-label">Overall Score</div>
    </div>
    <div class="metric">
      <div class="metric-value">${summary.totalFiles}</div>
      <div class="metric-label">Files Reviewed</div>
    </div>
    <div class="metric">
      <div class="metric-value">${summary.criticalIssues}</div>
      <div class="metric-label">Critical Issues</div>
    </div>
    <div class="metric">
      <div class="metric-value">${summary.highPriorityTests}</div>
      <div class="metric-label">Tests Needed</div>
    </div>
    <div class="metric">
      <div class="metric-value">${summary.refactoringOpportunities}</div>
      <div class="metric-label">Refactorings</div>
    </div>
  </div>

  <h2>🎯 Top Recommendations</h2>
  <ul>${recList || '<li>No recommendations at this time.</li>'}</ul>

  <h2>📁 File Details</h2>
  ${fileReviews.map(review => this.formatFileAsHtml(review)).join('') || '<p>This pull request changes no code files.</p>'}

  <footer>
    Generated at ${metadata.analyzedAt} • Duration: ${formatDuration(metadata.duration)}
  </footer>
</body>
</html>`;
  }

  private formatFileAsHtml({ file, codeQuality, testCoverage, refactorings }: FileReview): string {
    const list = (items: string[]): string => `<ul>${items.join('') || '<li>None found.</li>'}</ul>`;
    const text = (label: string, value: string): string =>
      `<div class="text">${label ? `<strong>${label}:</strong> ` : ''}${toHtml(value)}</div>`;
    // The severity "info" has no color of its own
    const item = (level: string, heading: string, kind: string, body: string): string => `
      <li class="rec-${level === 'info' ? 'low' : level}">
        <span class="priority">[${level.toUpperCase()}]</span><strong>${toHtml(heading)}</strong> <span class="meta">${kind}</span>
        ${body}
      </li>`;

    const issues = codeQuality.issues.map(issue =>
      item(issue.severity, `${file}:${issue.line}`, issue.category,
        text('', issue.description) + text('Fix', issue.suggestion))
    );
    const testGaps = testCoverage.untestedPaths.map(gap =>
      item(gap.priority, gap.location, gap.type,
        `${text('', gap.reasoning)}<strong>Suggested test:</strong>${htmlCode(gap.suggestedTest)}`)
    );
    const suggestions = refactorings.suggestions.map(suggestion =>
      item(suggestion.impact, suggestion.location, suggestion.type,
        `${text('', suggestion.description)}<strong>Before:</strong>${htmlCode(suggestion.before)}` +
        `<strong>After:</strong>${htmlCode(suggestion.after)}${text('Benefits', suggestion.benefits)}`)
    );

    return `
  <section>
    <h3>📄 ${escapeHtml(file)}</h3>
    <p class="meta">Quality score: ${codeQuality.overallScore}/100 • Coverage: ~${testCoverage.coverageEstimate}% • Test files: ${escapeHtml(testCoverage.testFiles.join(', ')) || 'none'}</p>
    <h4>Issues (${issues.length})</h4>
    ${text('', codeQuality.summary)}
    ${list(issues)}
    <h4>Test Gaps (${testGaps.length})</h4>
    ${text('', testCoverage.summary)}
    ${list(testGaps)}
    <h4>Refactoring Opportunities (${suggestions.length})</h4>
    ${text('', refactorings.summary)}
    ${list(suggestions)}
  </section>`;
  }

  /**
   * Generate formatted JSON report
   */
  generateJSONReport(report: ReviewReport): string {
    return JSON.stringify(report, null, 2);
  }
}
