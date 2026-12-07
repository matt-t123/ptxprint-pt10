"""Appliers for a request's `extras`: changes that are not plain ptxprint.cfg settings (user variables,
files, styles, pictures…). The bridge checks them (`check_extras`) before anything runs, so a refusal
writes nothing; ptx_apply.py applies them to PTXprint headless (`apply_extras`) before PTXprint's
writers run, then lets each write its own files (`write_extras`).

Each area adds an applier with `@applier("name")` in its own module (listed in ptx_bridge.AREA_MODULES
and imported by ptx_apply.py too). Never imports PTXprint at module level: the bridge imports this.
"""


class ExtrasError(Exception):
    """A plain-English refusal of an `extras` value."""


class Applier:
    def __init__(self, name):
        self.name = name

    def check(self, value, ctx):
        """The value made safe, or ExtrasError. ctx: {"projectDir", "config"} (the real project)."""
        return value

    def apply(self, view, value, ctx):
        """Sets the value in PTXprint's headless view, before its writers run."""

    def write(self, view, value, ctx):
        """Writes files PTXprint keeps outside ptxprint.cfg, after writeConfig (optional)."""


APPLIERS = {}
MAX_EXTRAS_JSON = 2 * 1024 * 1024      # a request carries at most this much in extras


def applier(name):
    """Class decorator: registers an Applier subclass under `name` (the key in `extras`)."""
    def register(cls):
        APPLIERS[name] = cls(name)
        return cls
    return register


def check_extras(extras, ctx):
    """{name: checked value} for a request's extras; ExtrasError for unknown names or bad values."""
    if extras in (None, {}):
        return {}
    if not isinstance(extras, dict):
        raise ExtrasError("The changes could not be read.")
    import json
    if len(json.dumps(extras, ensure_ascii=False)) > MAX_EXTRAS_JSON:
        raise ExtrasError("The changes are too large to send at once. Save some of them first.")
    res = {}
    for name, value in extras.items():
        a = APPLIERS.get(name)
        if a is None:
            raise ExtrasError("One of the changes sent can't be made here.")
        if value is None:
            continue
        res[name] = a.check(value, ctx)
    return res


def apply_extras(view, extras, ctx):
    for name, value in extras.items():
        APPLIERS[name].apply(view, value, ctx)


def write_extras(view, extras, ctx):
    for name, value in extras.items():
        APPLIERS[name].write(view, value, ctx)


# ---------------------------------------------------------------- user variables ([vars])

VAR_NAME_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")     # - as in PTXprint's \zvar|name\*


@applier("vars")
class VarsApplier(Applier):
    """PTXprint's user variables (Peripherals › Variables: \\zvar|name\\*), stored in [vars]:
    {"maintitle": "Ruth", …}; an empty string removes one."""

    def check(self, value, ctx):
        if not isinstance(value, dict):
            raise ExtrasError("The variables could not be read.")
        res = {}
        for k, v in value.items():
            if not isinstance(k, str) or not k or len(k) > 100 or not set(k) <= VAR_NAME_CHARS:
                raise ExtrasError(f"“{str(k)[:40]}” can't be a variable name: use letters, numbers, - and _.")
            if not isinstance(v, str) or len(v) > 2000 or "\n" in v or "\r" in v:
                raise ExtrasError(f"The value of the variable “{k}” could not be used.")
            res[k] = v
        return res

    def apply(self, view, value, ctx):
        for k, v in value.items():
            if v == "":
                view.pubvars.pop(k, None)
            else:
                view.setvar(k, v)
