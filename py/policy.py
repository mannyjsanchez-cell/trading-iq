"""Small Python strategy language for trusted, user-authored synthetic research.

Defense in depth, not a general-purpose Python sandbox. No arbitrary imports, private
attributes, reflective builtins, I/O, decorators, base classes, or unrestricted code.
Only synthetic data is permitted by the browser host. Keep credentials out of this runtime.
"""
import ast
import builtins
import hashlib
import math
from tradingiq import contract

_ALLOWED_IMPORTS = {"hashlib": hashlib, "math": math, "tradingiq.contract": contract}
_ALLOWED_FROM = {"tradingiq.contract": {"OrderIntent", "Requirements", "SignalOutput"}, "__future__": {"annotations"}, "math": {"sqrt", "log", "exp", "floor", "ceil", "isfinite", "fabs"}}
_ATTRS = set("""name version requires order_qty threshold lookback limit_offset_bps
universe sessions minute_volumes split_factor instrument_id minute_index session_date
bar_start_utc bar_end_utc open high low close volume source seq received_at_utc
late stale halted corrections last_price minute_label calendar_version as_of_utc
get setdefault append extend pop items values keys copy count index add discard update join
baseline sha256 encode hexdigest sqrt log exp floor ceil isfinite fabs
score status alert explanation suggested_order signal_name signal_version inputs_digest late_data
qty side order_type limit_price stop_price tif rationale""".split())
# Public strategy methods defined by the author are permitted when called on self.
_ALLOWED_NODES = (ast.Module,ast.Import,ast.ImportFrom,ast.alias,ast.ClassDef,ast.FunctionDef,ast.arguments,ast.arg,
    ast.Return,ast.Assign,ast.AnnAssign,ast.AugAssign,ast.Expr,ast.If,ast.IfExp,ast.For,ast.While,ast.Break,ast.Continue,ast.Pass,
    ast.Name,ast.Load,ast.Store,ast.Constant,ast.Attribute,ast.Subscript,ast.Slice,ast.List,ast.Tuple,ast.Dict,ast.Set,
    ast.ListComp,ast.DictComp,ast.SetComp,ast.GeneratorExp,ast.comprehension,ast.Call,ast.keyword,ast.Starred,
    ast.BinOp,ast.UnaryOp,ast.BoolOp,ast.Compare,ast.JoinedStr,ast.FormattedValue,
    ast.Add,ast.Sub,ast.Mult,ast.Div,ast.FloorDiv,ast.Mod,ast.Pow,ast.UAdd,ast.USub,ast.Not,ast.Invert,
    ast.BitOr,ast.BitAnd,ast.BitXor,ast.And,ast.Or,ast.Eq,ast.NotEq,ast.Lt,ast.LtE,ast.Gt,ast.GtE,ast.Is,ast.IsNot,ast.In,ast.NotIn)
_SAFE_NAMES = "abs all any bool dict enumerate float int len list max min range reversed round set sorted str sum tuple zip isinstance".split()
def validate_source(source):
    if not isinstance(source,str) or len(source)>200000: raise ValueError("Strategy exceeds source limit")
    tree=ast.parse(source,filename="my_signal.py")
    nodes=list(ast.walk(tree))
    if len(nodes)>12000: raise ValueError("Strategy exceeds AST limit")
    methods={n.name for n in nodes if isinstance(n,ast.FunctionDef) and not n.name.startswith("_")}
    for n in nodes:
        if not isinstance(n,_ALLOWED_NODES): raise ValueError("Unsupported Python construct: "+type(n).__name__)
        if isinstance(n,ast.Name) and n.id.startswith("_") and n.id!="_": raise ValueError("Private names are not allowed")
        if isinstance(n,ast.arg) and n.arg.startswith("_"): raise ValueError("Private argument names are not allowed")
        if isinstance(n,ast.Attribute) and (n.attr.startswith("_") or (n.attr not in _ATTRS and not (isinstance(n.value,ast.Name) and n.value.id=="self" and n.attr in methods))):
            raise ValueError("Attribute not allowed: "+n.attr)
        if isinstance(n,ast.ClassDef) and (n.name.startswith("_") or n.bases or n.keywords or n.decorator_list): raise ValueError("Only plain classes are allowed")
        if isinstance(n,ast.FunctionDef) and (n.decorator_list or (n.name.startswith("_") and n.name!="__init__")): raise ValueError("Private methods/decorators are not allowed")
        if isinstance(n,ast.Import):
            if any(a.name not in _ALLOWED_IMPORTS or (a.asname and a.asname.startswith("_")) for a in n.names):raise ValueError("Import not allowed")
        if isinstance(n,ast.ImportFrom):
            if n.level or n.module not in _ALLOWED_FROM or any(a.name not in _ALLOWED_FROM[n.module] or (a.asname and a.asname.startswith("_")) for a in n.names):raise ValueError("Import not allowed")
        if isinstance(n,ast.Constant) and isinstance(n.value,(str,bytes)) and len(n.value)>16000:raise ValueError("Constant too large")
    return tree

def _import(name,globals=None,locals=None,fromlist=(),level=0):
    if level or (name not in _ALLOWED_IMPORTS and name!="__future__"):raise ImportError("Module not permitted")
    if name=="__future__":return builtins.__import__(name,globals,locals,fromlist,level)
    if fromlist and any(x not in _ALLOWED_FROM.get(name,set()) for x in fromlist):raise ImportError("Import member not permitted")
    return _ALLOWED_IMPORTS[name]

def strategy_globals():
    result={n:getattr(builtins,n) for n in _SAFE_NAMES}
    result["__build_class__"]=builtins.__build_class__
    result["__import__"]=_import
    return {"__builtins__":result,"__name__":"my_signal"}
