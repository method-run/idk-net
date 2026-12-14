-- At most one next CA, as at most one current CA (0018).
CREATE UNIQUE INDEX "node_cas_one_next" ON "node_cas" ("role") WHERE "role" = 'next';
