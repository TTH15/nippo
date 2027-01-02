import { registerRootComponent } from "expo";
import "./src/backgroundVehicleLocation";
import { watchAppLinks } from "./src/appLinks";
import App from "./App";

// Expo エントリ。App を root component として登録する。
watchAppLinks();
registerRootComponent(App);
