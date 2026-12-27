import { describe, expect, it } from 'vitest';
import { parseArguments, validateEnvironment } from '../src/utils/validation.js';

describe('parseArguments', () => {
  it('accepts an owner, repo and PR number', () => {
    expect(parseArguments(['octocat', 'Hello-World.js', '42'])).toEqual({ owner: 'octocat', repo: 'Hello-World.js', prNumber: 42 });
  });

  it.each([
    [[], 'owner, repo, pr-number'],
    [['octocat', 'hello'], 'Missing argument(s): pr-number'],
    [['a', 'b', '1', '2'], 'Expected 3 arguments'],
    [['../x', 'b', '1'], 'Invalid owner'],
    [['a', '..', '1'], 'Invalid repo'],
    [['a', 'https://github.com/a/b', '1'], 'Invalid repo'],
    ...['0', '-1', '1.5', 'abc', '1e3', '12abc', '99999999999999999999'].map(pr => [['a', 'b', pr], 'Invalid PR number'] as const)
  ])('rejects %j and shows the usage', (args, message) => {
    expect(() => parseArguments([...args])).toThrow(message);
    expect(() => parseArguments([...args])).toThrow('Usage:');
  });
});

describe('validateEnvironment', () => {
  const base = { ANTHROPIC_MODEL: 'm', PROJECT_ROOT: process.cwd() };
  const aws = { AWS_ACCESS_KEY_ID: 'id', AWS_SECRET_ACCESS_KEY: 'secret' };

  it('detects the authentication method', () => {
    expect(validateEnvironment({ ...base, ANTHROPIC_API_KEY: 'k' })).toBe('anthropic');
    expect(validateEnvironment({ ...base, ...aws, AWS_REGION: 'us-east-1' })).toBe('bedrock');
    expect(validateEnvironment({ ...base, ...aws, ANTHROPIC_API_KEY: 'k' })).toBe('anthropic');
  });

  it.each([
    ['no credentials', base, 'No API credentials'],
    ['only half of the AWS credentials', { ...base, AWS_ACCESS_KEY_ID: 'id' }, 'No API credentials'],
    ['no AWS region', { ...base, ...aws }, 'AWS_REGION'],
    ['no model', { ...base, ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: '' }, 'ANTHROPIC_MODEL'],
    ['a wrong project root', { ...base, ANTHROPIC_API_KEY: 'k', PROJECT_ROOT: '/absolute/path/to/project/starter' }, 'PROJECT_ROOT']
  ])('rejects %s', (_, env, message) => {
    expect(() => validateEnvironment(env)).toThrow(message);
  });
});
