"use client";
import React from 'react';
import { defaultFilter } from 'cmdk';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Popover } from '@radix-ui/react-popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/ui/command';
import { PopoverContent, PopoverTrigger } from '@/ui/popover';
import { Button } from '@/ui/button';
import { cn } from '@/lib/utils';

interface ComboBoxOption<T> {
    value: T;
    label: string;
    // Shown in place of the label, which stays the text the search matches.
    content?: React.ReactNode;
}

interface ComboBoxProps<T> extends React.ComponentProps<"div"> {
    options: ComboBoxOption<T>[];
    placeholder?: string;
    searchPlaceholder?: string;
    value: T | undefined;
    setValue: (value: T) => void;
    disabled?: boolean;
    // The entry to offer for the typed text, or null. Its value shows as chosen once the caller has it in options.
    createOption?: (search: string) => { value: T; label: string } | null;
}

interface ComboBoxTriggerProps<T> {
    options: ComboBoxOption<T>[];
    value: T | undefined;
    placeholder?: string;
    open: boolean;
    disabled?: boolean;
    className?: string;
    id?: string;
}

function ComboBoxTrigger<T>({ options, value, placeholder, open, disabled, className, id }: ComboBoxTriggerProps<T>) {
    const currentItem = options.find((option) => option.value === value);

    return (
        <PopoverTrigger asChild>
            <Button id={id} className={className} variant="outline" role="combobox" aria-expanded={open} disabled={disabled}>
                {currentItem
                    ? (currentItem.content ?? <span className="truncate">{currentItem.label}</span>)
                    : <span className="truncate text-muted-foreground">{placeholder ?? ""}</span>}
                <ChevronsUpDown className="opacity-50" />
            </Button>
        </PopoverTrigger>
    );
}

interface ComboBoxOptionsProps<T> {
    options: ComboBoxOption<T>[];
    value: T | undefined;
    select: (selected: T) => void;
}

function ComboBoxOptions<T>({ options, value, select }: ComboBoxOptionsProps<T>) {
    return (
        <CommandGroup >
            {options.map((option) => (
                <CommandItem
                    key={String(option.value)}
                    value={String(option.value)}
                    keywords={[option.label]}
                    onSelect={() => select(option.value)}
                >
                    {option.content ?? option.label}
                    <Check
                        className={cn("ml-auto", value === option.value ? "opacity-100" : "opacity-0")}
                    />
                </CommandItem>
            ))}
        </CommandGroup>
    );
}

const CREATE_ITEM_VALUE = "combo-box-create";

const filterOptions: typeof defaultFilter = (value, search, keywords) => {
    // The lowest score that still shows, so the create entry stays below every option that matches.
    if (value === CREATE_ITEM_VALUE) {
        return Number.MIN_VALUE;
    }

    // Scores the label only: a value can be an id, which matches typed letters by accident.
    return defaultFilter("", search, keywords);
};

interface ComboBoxCreateItemProps<T> {
    created: { value: T; label: string };
    select: (selected: T) => void;
}

function ComboBoxCreateItem<T>({ created, select }: ComboBoxCreateItemProps<T>) {
    return (
        <CommandGroup>
            <CommandItem value={CREATE_ITEM_VALUE} onSelect={() => select(created.value)}>
                <Plus />
                <span className="truncate">{created.label}</span>
            </CommandItem>
        </CommandGroup>
    );
}

export default function ComboBox<T>({
    options,
    value,
    setValue,
    placeholder,
    searchPlaceholder,
    disabled,
    createOption,
    className,
    id,
}: ComboBoxProps<T>) {
    const [open, setOpen] = React.useState(false);
    const [search, setSearch] = React.useState("");

    if (!options) return <> </>
    const created = createOption && search ? createOption(search) : null;

    const select = (selected: T) => {
        setValue(selected);
        setOpen(false);
        setSearch("");
    };

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                setSearch("");
            }}
        >
            <ComboBoxTrigger
                options={options}
                value={value}
                placeholder={placeholder}
                open={open}
                disabled={disabled}
                className={className}
                id={id}
            />
            <PopoverContent className="min-w-(--radix-popover-trigger-width) p-0">
                <Command filter={filterOptions}>
                    <CommandInput placeholder={searchPlaceholder ?? placeholder ?? ""} value={search} onValueChange={setSearch} />
                    <CommandList >
                        {!created && <CommandEmpty>Not found.</CommandEmpty>}
                        <ComboBoxOptions options={options} value={value} select={select} />
                        {created && <ComboBoxCreateItem created={created} select={select} />}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
