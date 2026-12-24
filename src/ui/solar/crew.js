// Who is out, where each agent belongs, and what state it is in.
// No drawing and no clock, so it can be checked in plain Node.

export const ORBITS = 14;
/** Where on a shared orbit each extra agent sits, so two never touch. */
export const SEATS = [0, Math.PI, Math.PI / 2, (3 * Math.PI) / 2];
export const LIVE = ["working", "waiting", "checking", "idle"];
/** How strong an agent's model is, weakest first. It decides the kind of planet. */
export const TIERS = ["light", "medium", "strong", "strongest"];
export const MOONS = 6;

export class Crew {
  agents = new Map();
  #next = 1;

  spawn({ id = `agent-${this.#next++}`, name, task = "", tier = "medium", parent = null, reviews = null } = {}) {
    if (this.agents.has(id)) return null;
    const agent = {
      id, name: name ?? id, task, tier: TIERS.includes(tier) ? tier : "medium", parent: null, reviews: null,
      parts: { total: 0, done: 0 }, phase: "arriving", status: "working", ending: null, orbit: 0, seat: 0, moon: 0,
    };
    if (parent) {
      const p = this.agents.get(parent), taken = this.helpers(parent).map((h) => h.moon);
      if (!p || p.ending || p.parent || taken.length >= MOONS) return null;
      if (!taken.length) p.parts = { total: 0, done: 0 };
      p.parts.total++;
      Object.assign(agent, { parent, moon: [...Array(MOONS).keys()].find((i) => !taken.includes(i)) });
    } else {
      if (this.live(reviews) && !this.agents.get(reviews).parent) agent.reviews = reviews;
      if (!this.#seat(agent)) return null;
    }
    this.agents.set(id, agent);
    return agent;
  }

  /** Takes the emptiest orbit, innermost first. False when all are full. */
  #seat(agent) {
    const seated = Array.from({ length: ORBITS }, () => new Set());
    for (const a of this.agents.values()) if (a !== agent && !a.parent) seated[a.orbit].add(a.seat);
    const orbit = seated.reduce((best, s, i) => (s.size < seated[best].size ? i : best), 0);
    const seat = SEATS.findIndex((_, i) => !seated[orbit].has(i));
    if (seat < 0) return false;
    Object.assign(agent, { orbit, seat });
    return true;
  }

  live(id) {
    const a = this.agents.get(id);
    return !!a && !a.ending;
  }

  helpers(id) {
    return [...this.agents.values()].filter((a) => a.parent === id && !a.ending);
  }

  land(id) {
    const a = this.agents.get(id);
    if (a?.phase === "arriving") a.phase = "orbiting";
    return a?.ending ? this.#leave(a) : a;
  }

  /** Changes a live agent's status; one already leaving keeps its ending. */
  set(id, status) {
    if (!this.live(id) || !LIVE.includes(status)) return false;
    this.agents.get(id).status = status;
    return true;
  }

  /** "done" or "failed". An agent still flying out lands first, then leaves; its helpers go with it. */
  end(id, how) {
    if (!this.live(id) || (how !== "done" && how !== "failed")) return false;
    const a = this.agents.get(id);
    for (const h of this.helpers(id)) this.end(h.id, "done");
    a.ending = how;
    for (const other of this.agents.values()) if (other.reviews === id) other.reviews = null;
    if (a.phase === "orbiting") this.#leave(a);
    return true;
  }

  #leave(a) {
    a.phase = "leaving";
    a.status = a.ending;
    return a;
  }

  remove(id) {
    const a = this.agents.get(id), parent = this.agents.get(a?.parent);
    if (parent) parent.parts.done++;
    return this.agents.delete(id);
  }

  /** Live agents, helpers left out. */
  count(status) {
    let n = 0;
    for (const a of this.agents.values()) if (!a.ending && !a.parent && (!status || a.status === status)) n++;
    return n;
  }
}
