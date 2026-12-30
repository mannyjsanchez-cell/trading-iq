import json, pathlib, sys
# Reuse the isolated test module setup.
from test_policy import load,evaluate,ROOT
data=json.load(sys.stdin)
code=(ROOT/"py/rel_cum_volume.py").read_text().replace("from ..contract import","from tradingiq.contract import")
meta=json.loads(load(code,json.dumps({"order_qty":data["qty"]}),json.dumps(data["history"]),json.dumps(data["universe"]),data["date"]))
if not meta["ok"]: raise RuntimeError(meta["error"])
for batch in data["batches"]:
    print(evaluate(batch,500))
