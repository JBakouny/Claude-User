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

test("upgrade preserves documents and isolates chats and confirmed project deletes", async () => {
  const db = new PGlite();
  const alice = crypto.randomUUID(),
    bob = crypto.randomUUID();
  const first = async (sql, params = []) =>
    (await db.query(sql, params)).rows[0];
  const asUser = (id) =>
    db.exec(`reset role; set role authenticated; set app.uid='${id}';`);
  const migrate = async (file) =>
    db.exec(
      await readFile(
        new URL("../supabase/migrations/" + file, import.meta.url),
        "utf8",
      ),
    );
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select current_setting('app.uid',true)::uuid $$;
      grant usage on schema auth to authenticated; insert into auth.users values ('${alice}'),('${bob}');`);
    await migrate("202612190001_workroom.sql");
    await db.exec(
      `insert into workroom_members values ('${alice}'),('${bob}')`,
    );
    await asUser(alice);
    const { id: project } = await first(
      "insert into projects(title) values ('Fixture') returning id",
    );
    const { id: document } = await first(
      "insert into documents(project_id,title,kind,source) values ($1,'Legacy','text','original') returning id",
      [project],
    );
    await db.exec("reset role");
    await db.query(
      "insert into turns(id,owner_id,document_id,prompt,output,status) values (gen_random_uuid(),$1,$2,'old','original reply','complete')",
      [alice, document],
    );
    await migrate("202612220001_project_chats.sql");
    await asUser(alice);
    assert.equal(
      (await first("select output from turns")).output,
      "original reply",
    );
    const { id: personal } = await first(
      "insert into chats(title) values ('Personal') returning id",
    );
    const { id: chat } = await first(
      "insert into chats(project_id,title) values ($1,'Scoped') returning id",
      [project],
    );
    await db.query(
      "update projects set title='Renamed',description='Updated' where id=$1",
      [project],
    );
    await db.exec("reset role");
    for (const id of [chat, personal])
      await db.query(
        "insert into turns(id,owner_id,chat_id,prompt,status) values (gen_random_uuid(),$1,$2,'Hi','complete')",
        [alice, id],
      );
    await assert.rejects(
      db.query(
        "insert into turns(id,owner_id,chat_id,document_id,prompt,status) values (gen_random_uuid(),$1,$2,$3,'Hi','complete')",
        [alice, chat, document],
      ),
    );
    await assert.rejects(
      db.query(
        "insert into turns(id,owner_id,chat_id,prompt,status) values (gen_random_uuid(),$1,$2,'Hi','complete')",
        [bob, chat],
      ),
    );
    await asUser(bob);
    assert.deepEqual((await db.query("select * from chats")).rows, []);
    assert.equal(
      await first("delete from projects where id=$1 returning id", [project]),
      undefined,
    );
    await assert.rejects(
      db.query("insert into chats(project_id,title) values ($1,'Foreign')", [
        project,
      ]),
    );
    await db.exec(
      `reset role; delete from workroom_members where user_id='${alice}'`,
    );
    await asUser(alice);
    assert.equal(
      await first("delete from projects where id=$1 returning id", [project]),
      undefined,
    );
    await db.exec(
      `reset role; insert into workroom_members values ('${alice}')`,
    );
    await asUser(alice);
    assert.equal(
      (await first("delete from projects where id=$1 returning id", [project]))
        .id,
      project,
    );
    await db.exec("reset role");
    assert.deepEqual((await db.query("select chat_id from turns")).rows, [
      { chat_id: personal },
    ]);
    assert.deepEqual((await db.query("select id from chats")).rows, [
      { id: personal },
    ]);
    assert.equal(await first("select id from documents"), undefined);
  } finally {
    await db.close();
  }
});
