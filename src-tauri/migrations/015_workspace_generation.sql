-- 2026-12-19：跨进程共用当前学习库标识，不随工作区快照导入或回退。
CREATE TABLE workspace_generation (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    token TEXT NOT NULL
) STRICT;
INSERT INTO workspace_generation (id, token) VALUES (1, lower(hex(randomblob(16))));
