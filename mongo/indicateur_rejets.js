// J2-09 - Indicateur de qualité : taux de rejet des saisies d'inspection.
// Exécution : docker exec -i queenbee-mongodb mongosh queenbee --quiet < mongo/indicateur_rejets.js
// taux de rejet = rejets / (rejets + inspections créées) sur la période.
// Les inspections créées sont comptées grâce au champ de traçabilité cree_le
// (les inspections antérieures à J2 n'en ont pas et ne sont donc pas comptées).
const PERIODE_HEURES = 24;
const depuis = new Date(Date.now() - PERIODE_HEURES * 3600 * 1000);
const nbRejets = db.rejets.countDocuments({ date: { $gte: depuis } });
const nbCreees = db.inspections.countDocuments({ cree_le: { $gte: depuis } });
const taux = nbRejets + nbCreees === 0 ? 0 : (100 * nbRejets) / (nbRejets + nbCreees);
print(`Période : ${PERIODE_HEURES} h | inspections créées : ${nbCreees} | rejets : ${nbRejets} | taux de rejet : ${taux.toFixed(1)} %`);
print("Rejets par code HTTP et motif :");
db.rejets.aggregate([
    { $match: { date: { $gte: depuis } } },
    { $group: { _id: { code: "$code_http", motif: "$motif" }, n: { $sum: 1 } } },
    { $sort: { n: -1 } }
]).forEach(r => print(`  ${r._id.code} | ${r.n} | ${r._id.motif}`));
