export const LOCAL_PORT: number;
export function startLocalPostgres(options?: { dir?: string; port?: number; flags?: string[] }): Promise<{ stop(): Promise<void> }>;
