export interface SqlStatement {
  sql: string;
  params: unknown[];
}

export interface Sql {
  all<T>(query: string, params?: unknown[]): Promise<T[]>;
  first<T>(query: string, params?: unknown[]): Promise<T | null>;
  run(query: string, params?: unknown[]): Promise<void>;
  batch(statements: SqlStatement[]): Promise<void>;
}

export function d1Sql(db: D1Database): Sql {
  return {
    async all<T>(query: string, params: unknown[] = []): Promise<T[]> {
      const result = await db
        .prepare(query)
        .bind(...params)
        .all<T>();
      return result.results;
    },
    async first<T>(query: string, params: unknown[] = []): Promise<T | null> {
      const row = await db
        .prepare(query)
        .bind(...params)
        .first<T>();
      return row ?? null;
    },
    async run(query: string, params: unknown[] = []): Promise<void> {
      await db
        .prepare(query)
        .bind(...params)
        .run();
    },
    async batch(statements: SqlStatement[]): Promise<void> {
      if (statements.length === 0) return;
      const chunkSize = 40;
      for (let index = 0; index < statements.length; index += chunkSize) {
        const chunk = statements.slice(index, index + chunkSize);
        await db.batch(
          chunk.map((statement) => db.prepare(statement.sql).bind(...statement.params)),
        );
      }
    },
  };
}
