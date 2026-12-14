export interface TaskAcceptanceContract {
  version: 1;
  artifacts: {id: string; path: string}[];
  checks: {id: string; execution: {mode: 'argv'; program: string; args: string[]; timeoutSeconds: number}; inputs: string[]; reproduce?: {exitCode: number; outputIncludes: string}}[];
}
