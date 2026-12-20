# Input: GET /_security/role. Output: one {name, body} per role that grants $alias but not yet $want, with $want added
# next to $alias and the body ready for PUT /_security/role/<name>. Reserved (built-in) roles are never touched.
to_entries[]
| select(.value.metadata._reserved != true)
| .value as $role
| ($role.indices // []) as $indices
| ($indices | map(if (.names | index($alias)) != null and (.names | index($want)) == null then .names += [$want] else . end)) as $granted
| select($granted != $indices)
| {name: .key, body: ($role | del(.transient_metadata) | .indices = $granted)}
