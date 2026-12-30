import json, pathlib, shutil, sys, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
TMP=tempfile.TemporaryDirectory()
p=pathlib.Path(TMP.name)
(p/"tradingiq").mkdir()
(p/"tradingiq"/"__init__.py").write_text("")
for src,dst in [("contract.py","tradingiq/contract.py"),("policy.py","tiq_policy.py"),("harness.py","tiq_harness.py")]:
    shutil.copy(ROOT/"py"/src,p/dst)
sys.path.insert(0,TMP.name)
from tiq_policy import validate_source
from tiq_harness import load,evaluate
class StrategyTest(unittest.TestCase):
    def test_restrictions(self):
        for code in ["import os","import js","open('/etc/passwd')", "x = (1).__class__", "from tradingiq.contract import __builtins__", "getattr(x,'__class__')", "class X(object): pass"]:
            # Unknown public call names are rejected at execution by restricted builtins.
            if code.startswith(("open","getattr")):
                self.assertFalse(json.loads(load(code,"{}","{}","[]","2026-11-20"))["ok"])
            else:
                with self.assertRaises(ValueError): validate_source(code)
    def test_reference_warmup(self):
        sc=json.loads((ROOT/"data/reference.json").read_text())
        hist=json.loads((ROOT/"data/reference_history.json").read_text())["instruments"]
        code=(ROOT/"py/rel_cum_volume.py").read_text().replace("from ..contract import","from tradingiq.contract import")
        result=json.loads(load(code,json.dumps({"order_qty":100}),json.dumps(hist),json.dumps([i["id"] for i in sc["instruments"]]),sc["session_date"]))
        self.assertTrue(result["ok"],result)
        self.assertEqual(result["version"],"1.1.0")
    def test_example(self):
        code=(ROOT/"py/example_signal.py").read_text()
        result=json.loads(load(code,'{"order_qty":100}',"{}","[\"TEST\"]","2026-11-20"))
        self.assertTrue(result["ok"],result)
if __name__=="__main__":unittest.main()
