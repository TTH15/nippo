// expo-widgets はAndroidのウィジェットを自動で描き直さない（updatePeriodMillis=0）。
// 日付が変わっても前日の予定が残るので、OSの最短の30分ごとに描き直す。通信はしない。
// app.json では expo-widgets より前に置く（後に書いた plugin の処理が先に動く）。
const { withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs"), path = require("node:path");
module.exports = config => withDangerousMod(config, ["android", async config => {
  const dir = path.join(config.modRequest.platformProjectRoot, "app/src/main/res/xml");
  const files = fs.readdirSync(dir).map(name => path.join(dir, name)).filter(file => fs.readFileSync(file, "utf8").includes("<appwidget-provider"));
  if (files.length !== 1) throw new Error("ウィジェットの設定ファイルを特定できません");
  const xml = fs.readFileSync(files[0], "utf8"), next = xml.replace('android:updatePeriodMillis="0"', 'android:updatePeriodMillis="1800000"');
  if (next === xml) throw new Error("ウィジェットの更新間隔を設定できません");
  fs.writeFileSync(files[0], next);
  return config;
}]);
