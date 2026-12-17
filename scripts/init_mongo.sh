#!/usr/bin/env bash
set -e
for col in hives inspections measures; do
  mongoimport --db queenbee --collection "$col" --jsonArray --file "/seed/$col.json"
done
mongosh queenbee --quiet --eval '
  for (const c of ["inspections", "measures"]) {
    db[c].updateMany({ date: { $type: "string" } }, [{ $set: { date: { $dateFromString: { dateString: "$date" } } } }]);
  }
'
