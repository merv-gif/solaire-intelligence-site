import { renderToString } from "react-dom/server";
import { writeFileSync } from "node:fs";
import { EnergyFlow } from "PORTAL/src/components/telemetry/EnergyFlow";
import { WaterFlow } from "PORTAL/src/components/telemetry/WaterFlow";
import { PoolFlow } from "PORTAL/src/components/telemetry/PoolFlow";
import { RelayFlow } from "PORTAL/src/components/telemetry/RelayFlow";

// Demo numbers: a sunny midday on a typical SI home.
const scenes: Record<string, JSX.Element> = {
  gateway: (
    <EnergyFlow pvPower={6240} gridPower={-1150} battPowerRaw={-2860} batterySoc={78} loadPower={2230}
      gridState="on" gridVoltage={236} pvToday={31.4} loadToday={14.2} battTimeLabel={null}
      ecmScore={17} ecmTier="Excellent" nonEssentialPower={null} inverterCount={1} siteType="home" gridMode="grid" live />
  ),
  water: (
    <WaterFlow levelPct={72} volume={3600} inflowRate={14} outflowRate={0} inflowToday={820} outflowToday={640}
      pump={true} valve={false} boreholeEnabled municipalEnabled boreholeFault={false} lowFlow={false} lowTank={false}
      critical={false} systemStatus="Daily Top-Up" retryWait={null} lowLevelPct={25} autoMode live />
  ),
  pool: (
    <PoolFlow poolTemp={27.5} targetTemp={29} pump={true} heatPump={true} heatPumpEnable light={false}
      pumpPower={780} heatPumpPower={1420} ecmScore={17} ecmTier="Excellent" pumpReason={null} heaterReason={null}
      dryRunTripped={false} maintenance={false} filterStatus="clean" live />
  ),
  geyser: (
    <RelayFlow ecmScore={17} ecmTier="Excellent" live
      channels={[{ n: 1, name: "Geyser", kind: "geyser", on: true, override: false, reason: "Running — ECM score 17 above threshold 12", power: 2850, watts: true }]} />
  ),
};

const strip = (h: string) => h.replace(/<!-- -->/g, "");
for (const [name, el] of Object.entries(scenes)) {
  writeFileSync(`out/${name}.html`, strip(renderToString(el, { identifierPrefix: `si${name}` })));
}
// Home page dashboard: water and pool in their compact (overview card) form.
writeFileSync("out/home-water.html", strip(renderToString(
  <WaterFlow levelPct={72} volume={3600} inflowRate={14} outflowRate={0} inflowToday={820} outflowToday={640}
    pump={true} valve={false} boreholeEnabled municipalEnabled systemStatus="Daily Top-Up" lowLevelPct={25} autoMode live compact />,
  { identifierPrefix: "sihw" })));
writeFileSync("out/home-pool.html", strip(renderToString(
  <PoolFlow poolTemp={27.5} targetTemp={29} pump={true} heatPump={true} heatPumpEnable light={false}
    pumpPower={780} heatPumpPower={1420} ecmScore={17} ecmTier="Excellent" filterStatus="clean" live compact />,
  { identifierPrefix: "sihp" })));
writeFileSync("out/home-gateway.html", strip(renderToString(
  <EnergyFlow pvPower={6240} gridPower={-1150} battPowerRaw={-2860} batterySoc={78} loadPower={2230}
    gridState="on" gridVoltage={236} pvToday={31.4} loadToday={14.2} ecmScore={17} ecmTier="Excellent"
    nonEssentialPower={null} inverterCount={1} siteType="home" gridMode="grid" live />,
  { identifierPrefix: "sihg" })));
console.log("ok");
