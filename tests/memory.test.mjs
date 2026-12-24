import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("memories, imported chats and new permissions stay with their owner", async () => {
  const db = new PGlite();
  const alice = crypto.randomUUID(), bob = crypto.randomUUID(), carol = crypto.randomUUID();
  const all = async (sql, params = []) => (await db.query(sql, params)).rows;
  const asUser = (id) => db.exec(`reset role; set role authenticated; set app.uid='${id}';`);
  const load = "select import_chat($1,$2,$3,$4,$5) as id";
  const turns = JSON.stringify([
    { prompt: "x".repeat(9000), output: "first", created_at: null }, { prompt: "second", output: "" },
  ]);
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select current_setting('app.uid',true)::uuid $$;
      grant usage on schema auth to authenticated; insert into auth.users values ('${alice}'),('${bob}'),('${carol}');`);
    const dir = new URL("../supabase/migrations/", import.meta.url);
    for (const file of (await readdir(dir)).sort()) await db.exec(await readFile(new URL(file, dir), "utf8"));
    await db.exec(`insert into workroom_members values ('${alice}'),('${bob}')`);
    await asUser(alice);
    const [{ id: project }] = await all("insert into projects(title) values ('P') returning id");
    await all("insert into memories(project_id,content) values ($1,'project note'),(null,'personal note')", [project]);
    await assert.rejects(all("insert into memories(content) values ('second personal memory')"));
    await assert.rejects(all("update memories set refreshing_at=now()"));
    const [{ id: chat }] = await all(load, ["k1", project, "Old chat", "2026-01-01", turns]);
    assert.ok(chat);
    assert.equal((await all(load, ["k1", project, "Old chat", null, turns]))[0].id, null, "same import twice");
    assert.deepEqual((await all("select output from turns order by created_at")).map((t) => t.output), ["first", ""]);
    await assert.rejects(all("insert into turns(id,owner_id,chat_id,prompt,status) values (gen_random_uuid(),$1,$2,'q','complete')", [alice, chat]));
    await all("update chats set title='Renamed',starred=true where id=$1", [chat]);
    await assert.rejects(all("update chats set project_id=null where id=$1", [chat]));
    const [{ id: turn }] = await all("select id from turns limit 1");
    const picture = "insert into turn_images(owner_id,turn_id,position,media_type,data) values ($1,$2,$3,'image/png','YQ==')";
    await assert.rejects(all(picture, [alice, turn, 1]), /permission denied/);
    await db.exec("reset role; set role service_role;");
    await all(picture, [alice, turn, 1]);
    await assert.rejects(all(picture, [bob, turn, 2]), /foreign key/);
    await assert.rejects(all(picture, [alice, turn, 5]), /check constraint/);
    await asUser(alice);
    assert.equal((await all("select data from turn_images")).length, 1);
    await assert.rejects(all("delete from turn_images"), /permission denied/);

    await asUser(bob);
    assert.equal((await all("select * from turn_images")).length, 0);
    assert.equal((await all("select * from memories")).length, 0);
    assert.equal((await all("update memories set content='x' returning id")).length, 0);
    assert.equal((await all("update chats set title='x' returning id")).length, 0);
    assert.equal((await all("delete from chats returning id")).length, 0);
    await assert.rejects(all("insert into memories(project_id,content) values ($1,'x')", [project]));
    await assert.rejects(all(load, ["k2", project, "Foreign project", null, turns]));
    assert.ok((await all(load, ["k1", null, "Same key, other owner", null, turns]))[0].id);

    await asUser(carol);
    await assert.rejects(all(load, ["k3", null, "Not a member", null, turns]), /not been granted/);
    await db.exec("reset role; set role anon;");
    await assert.rejects(all(load, ["k4", null, "Anonymous", null, turns]), /permission denied/);

    await asUser(alice);
    await all("delete from projects where id=$1", [project]);
    assert.deepEqual((await all("select content from memories")).map((m) => m.content), ["personal note"]);
    assert.equal((await all("select * from turns")).length, 0);
    await db.exec("reset role");
    assert.equal((await all("select * from turn_images")).length, 0, "pictures go with their chat");
  } finally {
    await db.close();
  }
});
