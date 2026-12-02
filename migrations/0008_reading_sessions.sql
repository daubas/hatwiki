CREATE TABLE reading_sessions (
  user_id INTEGER NOT NULL,
  page_id TEXT NOT NULL,
  round INTEGER NOT NULL CHECK (round > 0),
  round_json TEXT NOT NULL,
  responses_json TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, page_id)
);

CREATE INDEX reading_sessions_user_id ON reading_sessions(user_id);
