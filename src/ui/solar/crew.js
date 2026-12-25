// Which planets are out, where each belongs, and what state it is in.
// No drawing and no clock, so it can be checked in plain Node.

export const ORBITS = 14;
/** Where on a shared orbit each extra planet sits, so two never touch. */
export const SEATS = [0, Math.PI, Math.PI / 2, (3 * Math.PI) / 2];
export const LIVE = ["working", "waiting", "idle"];

export class Crew {
  agents = new Map();

  spawn({ id, tier }) {
    if (this.agents.has(id)) return null;
    const agent = { id, name: id, task: "", tier, phase: "arriving", status: "working", ending: null, orbit: 0, seat: 0 };
    if (!this.#seat(agent)) return null;
    this.agents.set(id, agent);
    return agent;
  }

  /** Takes the emptiest orbit, innermost first. False when all are full. */
  #seat(agent) {
    const seated = Array.from({ length: ORBITS }, () => new Set());
    for (const a of this.agents.values()) seated[a.orbit].add(a.seat);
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

  land(id) {
    const a = this.agents.get(id);
    if (a?.phase === "arriving") a.phase = "orbiting";
    return a?.ending ? this.#leave(a) : a;
  }

  /** Changes a live planet's status; one already leaving keeps its ending. */
  set(id, status) {
    if (!this.live(id) || !LIVE.includes(status)) return false;
    this.agents.get(id).status = status;
    return true;
  }

  /** One still flying out lands first, then leaves. */
  end(id) {
    if (!this.live(id)) return false;
    const a = this.agents.get(id);
    a.ending = "done";
    if (a.phase === "orbiting") this.#leave(a);
    return true;
  }

  #leave(a) {
    a.phase = "leaving";
    a.status = a.ending;
    return a;
  }

  remove(id) {
    return this.agents.delete(id);
  }

  /** Planets not on their way home. */
  count(status) {
    let n = 0;
    for (const a of this.agents.values()) if (!a.ending && (!status || a.status === status)) n++;
    return n;
  }
}
