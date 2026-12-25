/** What a column of a contacts table can hold, for the list next to each column. */
import { uiLabel } from '@tiffin/core';
import type { ColumnUse } from '@tiffin/tools/lib/contacts';

export interface Choice {
	label: string;
	use: ColumnUse;
}

const plain = (field: ColumnUse['field'], label: string): Choice => ({ label, use: { field } });
const phone = (type: string, label: string): Choice => ({ label, use: { field: 'phone', type } });
const email = (type: string, label: string): Choice => ({ label, use: { field: 'email', type } });
/** Parts of an address in one row belong together. */
const place = (part: NonNullable<ColumnUse['part']>, label: string): Choice => ({
	label,
	use: { field: 'address', part, type: 'other', set: 'address-other' }
});

export const choices: Choice[] = [
	plain('name', uiLabel('Full name')),
	plain('given', uiLabel('First name')),
	plain('middle', uiLabel('Middle name')),
	plain('family', uiLabel('Last name')),
	plain('prefix', uiLabel('Title, such as Dr')),
	plain('suffix', uiLabel('Suffix, such as Jr')),
	plain('nickname', uiLabel('Nickname')),
	phone('mobile', uiLabel('Mobile number')),
	phone('home', uiLabel('Home phone')),
	phone('work', uiLabel('Work phone')),
	phone('other', uiLabel('Another phone')),
	email('home', uiLabel('Home email')),
	email('work', uiLabel('Work email')),
	email('other', uiLabel('Another email')),
	plain('company', uiLabel('Company')),
	plain('department', uiLabel('Department')),
	plain('title', uiLabel('Job title')),
	place('street', uiLabel('Street')),
	place('extra', uiLabel('Second address line')),
	place('box', uiLabel('PO box')),
	place('city', uiLabel('City')),
	place('region', uiLabel('State')),
	place('postcode', uiLabel('Postcode or PIN code')),
	place('country', uiLabel('Country')),
	plain('url', uiLabel('Website')),
	plain('birthday', uiLabel('Birthday')),
	plain('anniversary', uiLabel('Anniversary')),
	plain('groups', uiLabel('Groups')),
	plain('notes', uiLabel('Notes'))
];

const same = (a: ColumnUse, b: ColumnUse) =>
	a.field === b.field && a.type === b.type && a.part === b.part && a.set === b.set;

/** Which choice a guess is, or -1 when it says more than any of them, such as "the type of phone 2". */
export const choiceOf = (use: ColumnUse | null) =>
	use ? choices.findIndex((choice) => same(choice.use, use)) : -1;
