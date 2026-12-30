// 天気と時刻。どこから取るかは決めず、シーンには結果だけを渡す。
export type Weather = "clear" | "cloudy" | "rain";
export const WEATHERS: readonly (readonly [Weather, string])[] = [["clear", "晴れ"], ["cloudy", "くもり"], ["rain", "雨"]];
type Mode = "idle" | "working" | "moving" | "off";

/** 日の出・日の入りから夜かどうかを求める（誤差は数分）。既定の地点は京都。 */
export function isNight(date: Date, latitude = 35.01, longitude = 135.77) {
  const rad = Math.PI / 180, days = date.getTime() / 86_400_000 - 10957.5;
  const anomaly = (357.529 + .98560028 * days) * rad, sun = (280.459 + .98564736 * days + 1.915 * Math.sin(anomaly) + .02 * Math.sin(2 * anomaly)) * rad, tilt = 23.439 * rad;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(sun)), ascension = Math.atan2(Math.cos(tilt) * Math.sin(sun), Math.cos(sun));
  const hour = (280.46062 + 360.98564737 * days + longitude) * rad - ascension;
  return Math.sin(latitude * rad) * Math.sin(declination) + Math.cos(latitude * rad) * Math.cos(declination) * Math.cos(hour) < Math.sin(-.833 * rad);
}
/** 前照灯と尾灯。走っている間だけ、夜と雨で点ける。 */
export const lightsOn = (mode: Mode, night: boolean, weather: Weather) => (mode === "working" || mode === "moving") && (night || weather === "rain");
/** 描き続ける必要があるか。稼働前は静止、休みは雨のときだけ動く。 */
export const sceneMoves = (mode: Mode, weather: Weather) => mode === "working" || mode === "moving" || mode === "off" && weather === "rain";
