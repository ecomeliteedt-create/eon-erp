INSERT OR REPLACE INTO docs (col,id,data,deleted,by,at,seq) VALUES ('ops','bal','{"name":"Bala","role":"staff"}',0,'seed',1700000000000,(SELECT COALESCE(MAX(seq),0)+1 FROM docs));
INSERT OR REPLACE INTO docs (col,id,data,deleted,by,at,seq) VALUES ('ops','emo','{"name":"😀 Smile Demo","role":"staff"}',0,'seed',1700000000000,(SELECT COALESCE(MAX(seq),0)+1 FROM docs));
INSERT OR REPLACE INTO docs (col,id,data,deleted,by,at,seq) VALUES ('ops','evil','{"name":"<img src=x onerror=window.__xss=1> & \"Q\" Demo","role":"staff"}',0,'seed',1700000000000,(SELECT COALESCE(MAX(seq),0)+1 FROM docs));
