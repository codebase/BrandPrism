// Docker reports both requested and live port bindings. An exposed but
// unpublished port can appear with a null value in NetworkSettings.Ports.
export function onlyLocalPort(raw, port) {
  const ports = JSON.parse(raw);
  const bindings = ports?.["2342/tcp"];
  return Array.isArray(bindings) && bindings.length === 1 && bindings[0]?.HostIp === "127.0.0.1" &&
    bindings[0].HostPort === port && Object.entries(ports).every(([key, list]) => key === "2342/tcp" || list == null);
}
