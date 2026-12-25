import { Sqlite } from "../../native/sqlite/Sqlite.native";

type Value = string | number | null | Uint8Array;

/** The part of a database that the client cache uses, over BakeNative's Sqlite module. */
export class SQLiteDatabase {
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly handle: string) {}

  /** One statement at a time, so nothing gets inside another caller's transaction. */
  private inTurn<Result>(run: () => Promise<Result>): Promise<Result> {
    const turn = this.last.then(run, run);
    this.last = turn.catch(() => undefined);
    return turn;
  }

  execAsync(source: string): Promise<void> {
    return this.inTurn(async () => {
      for (const statement of source.split(";").map((part) => part.trim())) {
        if (!statement) continue;
        // SQLite answers `PRAGMA journal_mode = …` with a row, which only a query may.
        if (/^pragma/i.test(statement)) await Sqlite.query(this.handle, statement);
        else await Sqlite.execute(this.handle, statement);
      }
    });
  }

  runAsync(sql: string, ...params: Array<Value>): Promise<void> {
    if (params.some((value) => value instanceof Uint8Array))
      return Promise.reject(new Error("Sqlite takes no bytes; store them as text."));
    return this.inTurn(async () => {
      await Sqlite.execute(this.handle, sql, params);
    });
  }

  getAllAsync<Row>(sql: string, ...params: Array<Value>): Promise<Array<Row>> {
    return this.inTurn(async () => {
      const { columns, rows } = await Sqlite.query(this.handle, sql, params);
      return rows.map(
        (row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])) as Row,
      );
    });
  }

  async getFirstAsync<Row>(sql: string, ...params: Array<Value>): Promise<Row | null> {
    return (await this.getAllAsync<Row>(sql, ...params))[0] ?? null;
  }

  async withExclusiveTransactionAsync(
    run: (transaction: SQLiteDatabase) => Promise<void>,
  ): Promise<void> {
    await this.inTurn(async () => {
      const inside = new SQLiteDatabase(this.handle);
      await Sqlite.execute(this.handle, "BEGIN IMMEDIATE");
      try {
        await run(inside);
        await Sqlite.execute(this.handle, "COMMIT");
      } catch (error) {
        await Sqlite.execute(this.handle, "ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }

  closeAsync(): Promise<void> {
    return this.inTurn(() => Sqlite.close(this.handle));
  }
}

export const openDatabaseAsync = async (name: string) =>
  new SQLiteDatabase(await Sqlite.open(name));
