import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
test("Postgres enforces membership, ownership and backend-only generation records", async () => {
  const db = new PGlite();
  const alice = crypto.randomUUID(),
    bob = crypto.randomUUID();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select current_setting('app.uid',true)::uuid $$;
 grant usage on schema auth to authenticated; insert into auth.users values ('${alice}'),('${bob}');`);
    await db.exec(
      await readFile(
        new URL(
          "../supabase/migrations/202612190001_workroom.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await db.exec(
      `insert into public.workroom_members values ('${alice}'); set role authenticated; set app.uid='${alice}';`,
    );
    const project = (
      await db.query(
        "insert into projects(title) values ('Research') returning id",
      )
    ).rows[0].id;
    const doc = (
      await db.query(
        "insert into documents(project_id,title,kind,source) values ($1,'Report','text','draft') returning id",
        [project],
      )
    ).rows[0].id;
    await assert.rejects(
      db.query(
        "insert into turns(id,owner_id,document_id,prompt,status) values ($1,$2,$3,'q','complete')",
        [crypto.randomUUID(), alice, doc],
      ),
    );
    await db.exec(`set app.uid='${bob}'`);
    await assert.rejects(
      db.query("insert into projects(title) values ('Unauthorized')"),
    );
    await db.exec(
      `reset role; insert into workroom_members values ('${bob}'); set role authenticated;`,
    );
    assert.equal((await db.query("select * from documents")).rows.length, 0);
    await assert.rejects(
      db.query(
        "insert into documents(project_id,title,kind,source) values ($1,'Foreign','text','')",
        [project],
      ),
    );
    await db.exec(
      `reset role; delete from workroom_members where user_id='${alice}'; set role authenticated; set app.uid='${alice}'`,
    );
    assert.equal((await db.query("select * from projects")).rows.length, 0);
  } finally {
    await db.close();
  }
});
