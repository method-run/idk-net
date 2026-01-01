# Session Handoff: Implementation Planning

**Date:** 2025-01-01
**Purpose:** Context for next session to continue implementation planning

---

## What We Decided

### Goals for Implementation Breakdown
- Break into **achievable chunks with demo-ability**
- Support **test-driven development**
- **De-risk** the project by validating assumptions early
- Avoid writing code too long between internal milestones
- Eventually demo on two devices on different home networks

### Biggest Risk
**Network reachability** - mDNS, UPnP, NAT traversal, cross-network connectivity. These depend on external factors that are hard to control.

### Development Environment Phases
1. **Localhost first** (two processes on same machine) - validates crypto/gateway logic
2. **Mac + Raspberry Pi on home network** - validates real mDNS, local routing
3. **Two separate networks** - validates public IP connectivity

**Hardware:** MacBook for dev, Raspberry Pi 5 for target hardware testing

---

## Milestone Sequence

| # | Demo Moment | Proves | Estimate |
|---|-------------|--------|----------|
| 1 | "I can generate an identity" | Crypto works, identity model sound | 1-2 hrs |
| 2 | "I can sign and verify a request" | Auth scheme works | 2-4 hrs |
| 3 | "Gateway blocks unsigned requests" | Gatekeeper concept works | 4-8 hrs |
| 4 | "Two nodes can talk to each other" | Whole flow works | 1-2 days |

**Decision:** Start with Milestone 2 (Milestone 1 gets built as part of it)

---

## Next Session

Create detailed implementation plan for Milestone 2:
- Project structure setup (TypeScript, Fastify)
- Identity generation (Ed25519 keypair, contact card)
- Request signing
- Signature verification
- Demo: two processes, signed request round-trip

---

## References
- Design: `docs/plans/2025-12-31-idk-net-design.md`
- Overview: `docs/at-a-glance/`
