import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { REFACTORING_SUGGESTER_PROMPT } from '../prompts/index.js';

/**
 * Suggests behavior-preserving improvements to structure and clarity.
 * Returns JSON matching RefactoringSuggestionSchema.
 */
export const refactoringSuggester: AgentDefinition = {
  description:
    'Refactoring specialist. Use for every changed source file in a pull request to suggest behavior-preserving improvements: extracting functions or classes, modern language features, design patterns, and removing dead or redundant code, each with before/after code. Does not report bugs, vulnerabilities or missing tests.',
  prompt: REFACTORING_SUGGESTER_PROMPT,
  tools: ['Read', 'Grep', 'Glob', 'Skill', 'mcp__github__get_file_contents'],
  model: 'inherit'
};
