import sqlite3


def unversion(db):
    """Represent a pre-ledger fixture, never repair a versioned production DB."""
    db.execute("DROP TABLE schema_migrations")
    db.execute("PRAGMA user_version=0")


LEGACY_SCHEMA = """
CREATE TABLE projects (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL,
 directory TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE models (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, endpoint TEXT NOT NULL,
 model TEXT NOT NULL, key_env TEXT NOT NULL, tested_at TEXT, test_status TEXT,
 created_at TEXT NOT NULL
);
CREATE TABLE tasks (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
 title TEXT NOT NULL, goal TEXT NOT NULL, acceptance TEXT NOT NULL,
 files TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE runs (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
 request_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL, config TEXT NOT NULL,
 context TEXT NOT NULL, plan TEXT NOT NULL DEFAULT '[]',
 error TEXT, started_at TEXT, ended_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE agents (
 id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), parent_id TEXT,
 step_key TEXT NOT NULL, role TEXT NOT NULL, title TEXT NOT NULL,
 objective TEXT NOT NULL, model_id TEXT NOT NULL, status TEXT NOT NULL,
 output TEXT, started_at TEXT, ended_at TEXT, UNIQUE(run_id,step_key)
);
CREATE TABLE calls (
 id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
 agent_id TEXT REFERENCES agents(id), model_id TEXT NOT NULL,
 attempt INTEGER NOT NULL, status TEXT NOT NULL, requested_model TEXT NOT NULL,
 returned_model TEXT, input_tokens INTEGER, output_tokens INTEGER,
 duration_ms INTEGER, error TEXT, started_at TEXT NOT NULL, ended_at TEXT
);
CREATE TABLE artifacts (
 id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
 agent_id TEXT REFERENCES agents(id), title TEXT NOT NULL, kind TEXT NOT NULL,
 content TEXT NOT NULL, decision TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL
);
CREATE TABLE events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
 run_id TEXT REFERENCES runs(id), entity_id TEXT, kind TEXT NOT NULL,
 actor TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
"""


def legacy_database(directory):
    directory.mkdir(mode=0o700)
    path = directory / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.executescript(LEGACY_SCHEMA)
        db.execute("INSERT INTO projects VALUES('p','Legacy','goal','.','original notes','time')")
        db.execute("INSERT INTO models VALUES('m','Model','http://127.0.0.1','fake','',NULL,NULL,'time')")
        db.execute("INSERT INTO tasks VALUES('t','p','Task','goal','acceptance','[ \"a.py\" ]','time')")
        db.execute(
            "INSERT INTO runs VALUES('r','t','original-request','interrupted',"
            "'{ \"max_calls\" : 4 }','{\"text\":\"original\"}','[]',NULL,NULL,NULL,'time')"
        )
        db.execute(
            "INSERT INTO agents VALUES('a','r',NULL,'plan','planner','Plan','goal','m',"
            "'interrupted',NULL,NULL,NULL)"
        )
        db.execute(
            "INSERT INTO calls VALUES('c','r','a','m',1,'interrupted','fake',NULL,NULL,NULL,"
            "NULL,'outcome_unknown','time',NULL)"
        )
        db.execute(
            "INSERT INTO artifacts VALUES('artifact','r','a','Report','report','original body',"
            "'changes_requested','time')"
        )
        db.execute(
            "INSERT INTO events VALUES(12,'e','r','c','call.started','system','{ \"raw\" : true }','time')"
        )
    return path


def logical_snapshot(path):
    with sqlite3.connect(path) as db:
        objects = db.execute(
            "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name"
        ).fetchall()
        rows = {}
        for kind, name, _, _ in objects:
            if kind == "table":
                quoted = '"' + name.replace('"', '""') + '"'
                rows[name] = db.execute(f"SELECT * FROM {quoted} ORDER BY rowid").fetchall()
        return objects, rows, db.execute("PRAGMA user_version").fetchone()[0]
