// This module is included in the browser-WASM bundle. It is loaded only for the 2D presentation.
import { dotnet } from './_framework/dotnet.js';

export async function startRules() {
    const { getAssemblyExports, getConfig } = await dotnet.create();
    const { InkEmber: { Browser } } = await getAssemblyExports(getConfig().mainAssemblyName);
    return Browser;
}
