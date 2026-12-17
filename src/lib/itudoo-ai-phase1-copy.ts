import type { AiLanguage } from "./itudoo-ai-pilot-locale";
// Kriol should use the existing Portuguese fallback pending copy review.
const words={
 unsupported:["Essa alteração ainda não está disponível no assistente.","Cette modification n’est pas disponible dans l’assistant.","That change is not available in the assistant yet."],
 shortClarify:["Não consegui perceber este pedido. Podes dizê-lo de outra forma?","Je n’ai pas compris cette demande. Peux-tu la reformuler ?","I didn’t understand that request. Could you put it another way?"],
 composer:["Faz uma pergunta, pede uma ação ou anexa uma foto","Pose une question, demande une action ou joins une photo","Ask a question, request an action, or attach a photo"],
 voiceSource:["Pedido de stock por voz","Demande de stock par la voix","Stock request by voice"],
 reviewing:["A preparar o formulário…","Préparation du formulaire…","Preparing the form…"],
 stock:["Alterações em stock","Modifications du stock","Inventory changes"],
 market:["Rascunho da Lista de Feira","Brouillon de liste de courses","Shopping list draft"],
 confirm:["Confirmar todas as alterações","Confirmer toutes les modifications","Confirm all changes"],
 cancel:["Cancelar proposta","Annuler la proposition","Cancel proposal"],
 check:["Verificar linhas","Vérifier les lignes","Check rows"],
 delete:["Apagar rascunho","Supprimer le brouillon","Delete draft"],
 deleted:["Rascunho apagado. O stock não mudou.","Brouillon supprimé. Stock inchangé.","Draft deleted. Stock unchanged."],
 saved:["Lote confirmado. Todas as linhas foram aplicadas.","Lot confirmé. Toutes les lignes ont été appliquées.","Batch confirmed. Every row was applied."],
 draft:["Rascunho criado, sem registar compras nem mexer no stock.","Brouillon créé, sans achat ni modification du stock.","Draft created. No purchases recorded or stock changed."],
 draftUpdated:["Atualizei o mesmo rascunho. Não registei compras nem mexi no stock.","Même brouillon mis à jour. Aucun achat ni mouvement de stock.","Updated the same draft. No purchase or stock change."],
 draftChanged:["O rascunho mudou entretanto. Revê a versão atual e repete a alteração.","Le brouillon a changé. Vérifie la version actuelle et reformule la modification.","The draft changed. Review the latest version and repeat the edit."],
 draftUnavailable:["Este rascunho já não está disponível para editar. Cria outra lista.","Ce brouillon ne peut plus être modifié. Crée une autre liste.","This draft is no longer editable. Create another list."],
 draftWouldEmpty:["É o último artigo. Usa «Apagar rascunho» se quiseres retirar a lista toda.","C’est le dernier article. Utilise « Supprimer le brouillon » pour retirer toute la liste.","That is the last item. Use “Delete draft” to remove the whole list."],
 draftCategory:["Esse produto está no bar e na cozinha. Em qual secção queres mexer?","Ce produit figure au bar et en cuisine. Quelle section modifier ?","That item is in the bar and kitchen. Which section should I change?"],
 draftCost:["Essa linha já tem um custo estimado. Revê quantidade e custo na Lista de Feira.","Cette ligne a déjà un coût estimé. Vérifie la quantité et le coût dans la liste.","This line already has an estimated cost. Review the quantity and cost in the shopping list."],
 draftNotInList:["Esse produto não está nesta lista. Qual produto queres retirar?","Ce produit ne figure pas sur cette liste. Quel produit retirer ?","That item is not on this list. Which item should I remove?"],
 draftUnknown:["Não encontrei esse produto no catálogo. Qual é o nome no painel?","Produit introuvable dans le catalogue. Quel nom apparaît dans le tableau de bord ?","I couldn’t find that product. What name does the dashboard show?"],
 draftQuantity:["Essa quantidade não cabe na lista. Confirma quanto devo acrescentar ou retirar.","Cette quantité ne convient pas à la liste. Confirme combien ajouter ou retirer.","That quantity does not fit the list. Confirm how much to add or remove."],
 draftAskQuantity:["Que quantidade queres para o produto abaixo?","Quelle quantité veux-tu pour le produit ci-dessous ?","What quantity do you want for the item below?"],
 draftFirstItem:["A lista ainda está vazia. Qual produto e quantidade queres pôr primeiro?","La liste est encore vide. Quel produit et quelle quantité veux-tu ajouter ?","The list is still empty. Which product and quantity should I add first?"],
 stale:["Uma linha mudou. Nada foi gravado. Revê e verifica novamente.","Une ligne a changé. Rien n’a été enregistré. Vérifie à nouveau.","A row changed. Nothing was saved. Review and check again."],
 failed:["Não consegui preparar ou concluir esta ação. Tenta novamente.","Impossible de préparer ou de terminer cette action. Réessaie.","I couldn’t prepare or complete this action. Try again."],
 incomplete:["Revê as linhas assinaladas no formulário.","Vérifie les lignes signalées dans le formulaire.","Review the marked rows in the form."],
 missingName:["Confirma o produto desta linha.","Confirme le produit de cette ligne.","Confirm the product in this row."],
 missingQty:["Qual é a quantidade e a unidade?","Quelle quantité et quelle unité ?","What quantity and unit?"],
 duplicate:["Há um nome ou linha duplicada.","Il y a un nom ou une ligne en double.","There is a duplicate name or row."],
 unclear:["Linha incerta. Corrige ou confirma os dados.","Ligne incertaine. Corrige ou confirme les données.","Uncertain row. Correct or verify the details."],
 newFields:["Indica unidade, categoria e stock inicial.","Indique l’unité, la catégorie et le stock initial.","Set the unit, category, and opening stock."],
 supplierIssue:["Não encontrei um fornecedor único. Revê o nome.","Aucun fournisseur unique trouvé. Vérifie le nom.","No unique supplier matches. Check the name."],
 supplier:["Fornecedor (opcional)","Fournisseur (facultatif)","Supplier (optional)"],
 product:["Produto","Produit","Product"], quantity:["Quantidade","Quantité","Quantity"], unit:["Unidade","Unité","Unit"],
 newName:["Novo nome","Nouveau nom","New name"], action:["Alteração","Modification","Change"],
 add:["Adicionar a produto existente","Ajouter à un produit existant","Add to existing product"],
 rename:["Mudar nome no catálogo interno","Renommer dans le catalogue interne","Rename in internal catalogue"],
 create:["Criar produto no catálogo interno","Créer dans le catalogue interne","Create in internal catalogue"],
 type:["Tipo de produto","Type de produit","Product type"], ingredient:["Ingrediente","Ingrédient","Ingredient"],
 resale:["Revenda","Revente","Resale"], consumable:["Consumível","Consommable","Consumable"],
 choose:["Escolher","Choisir","Choose"], understood:["Dados revistos","Données vérifiées","Details checked"],
 remove:["Remover linha do formulário","Retirer la ligne du formulaire","Remove row from form"],
 addLine:["Adicionar linha","Ajouter une ligne","Add row"], cost:["Total estimado (FCFA)","Total estimé (FCFA)","Estimated line total (CFA)"],
 date:["Data da lista","Date de la liste","List date"], category:["Secção","Section","Section"], kitchen:["Cozinha","Cuisine","Kitchen"], bar:["Bar","Bar","Bar"],
 saveDraft:["Guardar só rascunho","Enregistrer le brouillon","Save draft only"],
 auto:["Estimativa para 3 dias: vendas dos últimos 7 dias completos menos o stock atual, apenas artigos rastreados à unidade entre os 20 mais vendidos. Sem preços inventados.","Estimation sur 3 jours à partir des ventes des 7 derniers jours complets et du stock actuel, pour les 20 meilleures ventes suivies à l’unité. Aucun prix inventé.","3-day estimate from the past 7 complete sales days and current stock, limited to the top 20 tracked unit sales. No prices guessed."],
 empty:["Não há dados suficientes para estimar reposição neste recorte. Diz-me o primeiro produto e a quantidade, ou preenche o rascunho abaixo.","Données insuffisantes pour estimer le réapprovisionnement. Indique le premier produit et sa quantité, ou remplis le brouillon ci-dessous.","Not enough data for a restocking estimate. Tell me the first product and quantity, or fill in the draft below."],
 undo:["Desfazer este lote","Annuler ce lot","Undo this batch"],
 undone:["Lote revertido; o comprovativo ficou no histórico.","Lot annulé ; le reçu est conservé.","Batch reversed; the receipt is kept."],
 staleUndo:["Não é possível desfazer em segurança. O stock pode ter mudado ou o prazo terminou.","Annulation non sûre : le stock a pu changer ou le délai a expiré.","This batch cannot be safely undone. Stock might have changed or the window expired."],
 receipt:["Comprovativo do lote","Reçu du lot","Batch receipt"], history:["Comprovativos anteriores","Reçus précédents","Previous receipts"],
 linked:["A quantidade ligada ao menu também muda; o custo médio pode ser limpo.","Le stock du menu lié change aussi ; le coût moyen peut être effacé.","Linked menu stock also changes and average cost may be cleared."],
 allOrNothing:["Ou são aplicadas todas as linhas, ou nenhuma. Não regista compras nem altera preços.","Toutes les lignes ou aucune. Aucun achat ni prix modifié.","All rows or none. No purchases or price changes."],
 pause:["Pausar novas chamadas à IA","Suspendre les nouveaux appels IA","Pause new AI calls"],
 resume:["Retomar novas chamadas à IA","Reprendre les nouveaux appels IA","Resume new AI calls"],
 reserved:["Reserva mensal estimada (USD)","Réserve mensuelle estimée (USD)","Estimated monthly reserve (USD)"],
 paused:["A IA está pausada ou atingiu o orçamento. As consultas locais continuam disponíveis.","IA en pause ou budget atteint. Les rapports locaux restent disponibles.","AI paused or budget reached. Local reports are still available."],
 warning:["A reserva mensal de utilização está perto do limite. Não é a fatura da OpenAI.","La réserve mensuelle approche de sa limite. Ce n’est pas la facture OpenAI.","The monthly reservation is nearing its limit. This is not the OpenAI bill."],
 limited:["Não foi possível usar a IA agora. Confirma o orçamento ou tenta mais tarde.","IA indisponible. Vérifie le budget ou réessaie plus tard.","AI unavailable. Check the budget or try later."],
};
export const phase1Text=(key:keyof typeof words,locale:AiLanguage)=>words[key][locale==="fr"?1:locale==="en"?2:0];
export type Phase1CopyKey=keyof typeof words;


// A missing detail may come from the model; never echo its generic fallback as if it understood.
export function phase1Clarification(message: string | null | undefined, locale: AiLanguage) {
 const clean=message?.trim()??"";
 const plain=clean.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
 const generic=/^(?:qual e o dado ou a alteracao|o que (?:queres|pretendes) (?:saber|alterar)|quel chiffre ou quelle modification|what figure or change|could you clarify|podes esclarecer (?:o pedido|a pergunta))\b/u.test(plain);
 return !clean||generic ? phase1Text("shortClarify",locale) : clean;
}
