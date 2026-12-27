import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorCodes, ReviewError } from './error-handler.js';

const USAGE = `Usage:   npm run dev -- <owner> <repo> <pr-number>
Example: npm run dev -- udacity cd14715-simple-todo-app 1`;

export interface ReviewTarget {
  owner: string;
  repo: string;
  prNumber: number;
}

export type AuthMethod = 'anthropic' | 'bedrock';

/** Validate the command-line arguments: owner, repo, PR number */
export function parseArguments(args: string[]): ReviewTarget {
  const fail = (problem: string): never => {
    throw new ReviewError(`${problem}\n\n${USAGE}`, ErrorCodes.INVALID_CONFIG);
  };

  const [owner, repo, prNumber] = args;
  if (!owner || !repo || !prNumber) {
    const missing = [!owner && 'owner', !repo && 'repo', !prNumber && 'pr-number'].filter(Boolean);
    return fail(`Missing argument(s): ${missing.join(', ')}`);
  }
  if (args.length > 3) return fail(`Expected 3 arguments but got ${args.length}`);

  // These values become part of the report file names, so only accept what GitHub allows
  if (!/^[a-z\d-]+$/i.test(owner)) return fail(`Invalid owner: "${owner}"`);
  if (!/^[\w.-]+$/.test(repo) || /^\.+$/.test(repo)) {
    return fail(`Invalid repo: "${repo}". Use only the name, not a URL.`);
  }
  if (!/^\d+$/.test(prNumber) || Number(prNumber) === 0 || !Number.isSafeInteger(Number(prNumber))) {
    return fail(`Invalid PR number: "${prNumber}". It must be a positive whole number.`);
  }
  return { owner, repo, prNumber: Number(prNumber) };
}

/**
 * Validate credentials, model and project root
 * @returns The authentication method to use. An Anthropic API key wins if both are configured.
 */
export function validateEnvironment(env: NodeJS.ProcessEnv): AuthMethod {
  const authMethod = getAuthMethod(env);

  if (!env.ANTHROPIC_MODEL) {
    throw new ReviewError(
      `ANTHROPIC_MODEL environment variable is required. Add it to your .env file:
  Anthropic API: ANTHROPIC_MODEL=claude-sonnet-5-5
  AWS Bedrock:   ANTHROPIC_MODEL=<the Bedrock model ID or inference profile ID from your AWS console>`,
      ErrorCodes.INVALID_CONFIG
    );
  }

  const projectRoot = env.PROJECT_ROOT || process.cwd();
  if (!existsSync(join(projectRoot, '.claude', 'skills'))) {
    throw new ReviewError(
      `No .claude/skills folder found in "${projectRoot}".
Set PROJECT_ROOT in your .env file to the absolute path of the project/starter folder.`,
      ErrorCodes.INVALID_CONFIG
    );
  }
  return authMethod;
}

function getAuthMethod(env: NodeJS.ProcessEnv): AuthMethod {
  if (env.ANTHROPIC_API_KEY) return 'anthropic';

  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    if (!env.AWS_REGION) {
      throw new ReviewError(
        'AWS credentials found, but AWS_REGION is not set. Add it to your .env file, for example:\n  AWS_REGION=us-east-1',
        ErrorCodes.INVALID_CONFIG
      );
    }
    return 'bedrock';
  }

  throw new ReviewError(
    `No API credentials found. Add one of these to your .env file:
  Anthropic API: ANTHROPIC_API_KEY=<your key>
  AWS Bedrock:   AWS_ACCESS_KEY_ID=<id>, AWS_SECRET_ACCESS_KEY=<secret> and AWS_REGION=<region>`,
    ErrorCodes.MISSING_API_KEY
  );
}
