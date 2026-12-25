import QtQuick
import "defaults.mjs" as Defaults
import "entries.mjs" as Entries

// The plugin's settings as properties, read from DMS's plugin data and read again when the settings page
// changes them. The chat changes some of them too (its look, the dictation language, the model): those go
// through save, so the settings page follows.
Item {
    id: store

    property var pluginService: null
    readonly property string pluginId: Defaults.PLUGIN_ID

    property string motion: load("motion")
    property string shortcut: load("shortcut")
    property bool windowFloat: load("windowFloat")
    property bool danceMusic: load("danceMusic")
    property bool weatherScenes: load("weatherScenes")
    property bool winterOutfit: load("winterOutfit")
    property string thinkDance: load("thinkDance")
    property string voice: load("voice")
    // the voice the strip's speaker turns back on, kept across restarts
    property string voiceBack: load("voiceBack")
    property string voiceEngine: load("voiceEngine")
    property string expressiveVoice: load("expressiveVoice")
    property string speakLang: load("speakLang")
    property int sleepAfter: load("sleepAfter")
    property string voiceLang: load("voiceLang")
    property string dictationEngine: load("dictationEngine")
    property string chatLang: load("chatLang")
    property string provider: load("provider")
    property string model: load("model")
    property string miniStyle: load("miniStyle")
    property bool miniIsland: load("miniIsland")
    property string miniSide: load("miniSide")
    property string miniScreens: load("miniScreens")
    property int miniStandby: load("miniStandby")
    property int miniWakeDelay: load("miniWakeDelay")
    property string miniSleep: load("miniSleep")
    property var miniKinds: load("miniKinds")
    property string miniMusic: load("miniMusic")
    property string miniReply: load("miniReply")
    readonly property bool comic: motion === "spiderverse"

    function load(key) {
        return pluginService ? pluginService.loadPluginData(pluginId, key, Defaults.DEFAULTS[key]) : Defaults.DEFAULTS[key];
    }
    function save(key, value) {
        if (pluginService)
            pluginService.savePluginData(pluginId, key, value);
    }
    // Bmo picks his look in the chat: it is the Motion setting
    function setMotion(v) {
        if (Entries.choiceValue("motion", v) !== undefined)
            save("motion", v);
    }
    // The strip's language button is the Dictation language setting
    function setVoiceLang(v) {
        if (Entries.choiceValue("voiceLang", v) !== undefined)
            save("voiceLang", v);
    }
    function setDictationEngine(v) {
        if (Entries.choiceValue("dictationEngine", v) !== undefined)
            save("dictationEngine", v);
    }
    // The chat's /lang writes the Reply language too, and /voice the Voice
    function setChatLang(v) {
        if (Entries.choiceValue("chatLang", v) !== undefined)
            save("chatLang", v);
    }
    function setVoice(v) {
        if (Entries.choiceValue("voice", v) !== undefined)
            save("voice", v);
    }
    // The strip's speaker: off, or back to what it was
    function toggleVoice() {
        if (voice === "off")
            save("voice", voiceBack !== "off" && Entries.choiceValue("voice", voiceBack) !== undefined ? voiceBack : "dictation");
        else {
            save("voiceBack", voice);
            save("voice", "off");
        }
    }
    // A model picked in the chat's menu becomes Settings › Model
    function setModel(provider, model) {
        if (!provider || !model)
            return;
        save("provider", provider);
        save("model", model);
    }

    Connections {
        target: store.pluginService
        function onPluginDataChanged(id) {
            if (id !== store.pluginId)
                return;
            for (const key in Defaults.DEFAULTS)
                store[key] = store.load(key);
        }
    }
}
