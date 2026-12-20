# A fake MPRIS player for the tests, on whatever session bus DBUS_SESSION_BUS_ADDRESS names (a private one): it
# answers as a player would and writes each call it gets to the log file, one per line. Args: its bus suffix, the log.
import sys

from gi.repository import Gio, GLib

XML = """<node>
<interface name="org.mpris.MediaPlayer2">
  <property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
</interface>
<interface name="org.mpris.MediaPlayer2.Player">
  <method name="Play"/><method name="Pause"/><method name="PlayPause"/><method name="Next"/><method name="Previous"/>
  <method name="Stop"/><method name="OpenUri"><arg type="s" direction="in"/></method>
  <property name="PlaybackStatus" type="s" access="read"/><property name="Metadata" type="a{sv}" access="read"/>
  <property name="Volume" type="d" access="readwrite"/><property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/><property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/><property name="CanControl" type="b" access="read"/>
</interface>
</node>"""
state = {"status": "Paused", "volume": 0.5}
log = open(sys.argv[2], "a")


def note(line):
    log.write(line + "\n")
    log.flush()


def call(conn, sender, path, iface, method, params, inv):
    note(method)
    if method == "Play" or (method == "PlayPause" and state["status"] != "Playing"):
        state["status"] = "Playing"
    elif method in ("Pause", "PlayPause", "Stop"):
        state["status"] = "Paused" if method != "Stop" else "Stopped"
    inv.return_value(None)


def get(conn, sender, path, iface, prop):
    meta = {
        "xesam:title": GLib.Variant("s", "One More Time"),
        "xesam:artist": GLib.Variant("as", ["Daft Punk"]),
        "xesam:album": GLib.Variant("s", "Discovery"),
    }
    return {
        "Identity": GLib.Variant("s", "Fake Player"),
        "DesktopEntry": GLib.Variant("s", "org.example.Fake"),
        "PlaybackStatus": GLib.Variant("s", state["status"]),
        "Metadata": GLib.Variant("a{sv}", meta),
        "Volume": GLib.Variant("d", state["volume"]),
        # it cannot go back: the tool must say so
        "CanGoPrevious": GLib.Variant("b", False),
    }.get(prop, GLib.Variant("b", True))


def put(conn, sender, path, iface, prop, value):
    state["volume"] = value.unpack()
    note("Volume %g" % state["volume"])
    return True


node = Gio.DBusNodeInfo.new_for_xml(XML)


def acquired(conn, name):
    for i in node.interfaces:
        conn.register_object("/org/mpris/MediaPlayer2", i, call, get, put)


Gio.bus_own_name(
    Gio.BusType.SESSION, "org.mpris.MediaPlayer2." + sys.argv[1], Gio.BusNameOwnerFlags.NONE, None, acquired, None
)
GLib.MainLoop().run()
