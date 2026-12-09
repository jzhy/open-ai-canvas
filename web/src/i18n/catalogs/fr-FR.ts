import { frFR as core } from "../messages/fr-FR";
import { frFR as create } from "../messages/areas/create/fr-FR";
import { frFR as library } from "../messages/areas/library/fr-FR";
import { frFR as account } from "../messages/areas/account/fr-FR";
import { frFR as canvasPage } from "../messages/areas/canvasPage/fr-FR";
import { frFR as canvasA } from "../messages/areas/canvasA/fr-FR";
import { frFR as canvasB } from "../messages/areas/canvasB/fr-FR";
import { frFR as canvasC } from "../messages/areas/canvasC/fr-FR";
import { frFR as drama } from "../messages/areas/drama/fr-FR";
import { frFR as ecommerce } from "../messages/areas/ecommerce/fr-FR";
import { personalAppearanceMessages } from "../personal-appearance-messages";
import { personalAvatarMessages } from "../personal-avatar-messages";
import { membershipMessages } from "../membership-messages";

export default {
    ...core,
    membership: membershipMessages["fr-FR"],
    personalAppearance: personalAppearanceMessages["fr-FR"],
    personalAvatar: personalAvatarMessages["fr-FR"],
    create,
    library,
    account,
    canvasPage,
    canvasA,
    canvasB,
    canvasC,
    drama,
    ecommerce,
};
