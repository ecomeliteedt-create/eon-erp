"""Turn files into SQL for a staging D1 table, so a deploy step inside Cloudflare can read them.
Usage: python3 -I stage_sql.py OUT.sql NAME=PATH [NAME=PATH...]   (each file is stored as hex chunks, in order)"""
import sys, hashlib
out, pairs = sys.argv[1], [a.split('=', 1) for a in sys.argv[2:]]
N = 20000  # bytes per row (40,000 hex characters)
with open(out, 'w') as f:
    f.write('CREATE TABLE IF NOT EXISTS stage (name TEXT NOT NULL, i INTEGER NOT NULL, hex TEXT NOT NULL, PRIMARY KEY (name, i));\n')
    for name, path in pairs:
        b = open(path, 'rb').read()
        f.write(f"DELETE FROM stage WHERE name='{name}';\n")
        for i in range(0, max(len(b), 1), N):
            f.write(f"INSERT INTO stage (name,i,hex) VALUES('{name}',{i // N},'{b[i:i + N].hex()}');\n")
        print(name, len(b), hashlib.sha256(b).hexdigest())
