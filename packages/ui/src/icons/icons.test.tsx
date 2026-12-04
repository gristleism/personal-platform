import { snapshotLooks } from "../testing/render";
import { Icon, ICON_NAMES } from "./index";

test("every icon", () => snapshotLooks(() => <>{ICON_NAMES.map((n) => <Icon key={n} name={n} />)}</>));
