# R75 expanded editor library

This integration uses the canonical catalog at `90ef480859eb0ea2feccd78dce14b0d721e17431`
and preserves the R75 editor and startup example. The main panel contains 118
base UGO. The transistor configuration dialog provides 112 source-locked
variants, which are inserted into a project only when placed.

The catalog projection uses source symbol IDs/revisions, physical pin mappings,
stroke widths, constant annotations and routing keepouts. The symbolic LED
`diode.led` uses revision 3 with its internal horizontal axis; it remains
non-electrical ink. The reactor's three-quarter circle is analytic in the
viewport and both SVG exporters.

Saved base definitions are not silently rewritten: existing custom geometry,
old revisions and physical connections remain as embedded in the project.
The explicit catalog upgrade adds missing IDs. Replacing a placed symbol with a
new revision is a separate migration and must not silently move connected pins.
The profile catalog remains DRAFT; availability does not imply normative
certification or Windows acceptance.
